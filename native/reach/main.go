// Reach runs once per query. There is no listening socket, daemon, model or
// account access. EOF on stdin is cancellation, including a parent crash.
package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"time"
)

func main() {
	runtime.GOMAXPROCS(3)
	if run(os.Stdin, os.Stdout) != nil {
		os.Exit(1)
	}
}
func run(in io.Reader, out io.Writer) error {
	return runWithClient(in, out, publicClient())
}
func runWithClient(in io.Reader, out io.Writer, client *http.Client) error {
	input := bufio.NewReader(io.LimitReader(in, 2<<20))
	line, err := input.ReadBytes('\n')
	if err != nil {
		return badQuery
	}
	dec := json.NewDecoder(bytes.NewReader(line))
	dec.DisallowUnknownFields()
	var req request
	if dec.Decode(&req) != nil || dec.Decode(new(any)) != io.EOF || req.Version != 1 {
		return badQuery
	}
	q, err := validate(req.Query)
	if err != nil {
		return err
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	name := "reach-evidence"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	go func() { input.ReadByte(); cancel() }()
	var store *storage
	if len(os.Args) == 2 && len(req.Key) == 32 {
		store, _ = openStorage(os.Args[1], req.Key, time.Now)
		if store != nil {
			defer store.db.Close()
		}
	}
	parser := &rustExtractor{ctx: ctx, binary: filepath.Join(filepath.Dir(exe), name)}
	defer parser.close()
	defer client.CloseIdleConnections()
	budget := 36
	if q.Deeper {
		budget = 96
	}
	enc := json.NewEncoder(out)
	net := newNetwork(client, budget)
	net.cooldowns = store
	e := engine{q: q, net: net, memo: memo{store: store, refresh: q.Refresh}, parser: parser, now: time.Now,
		emit: func(ev Event) {
			if err == nil {
				err = enc.Encode(ev)
				if err != nil {
					cancel()
				}
			}
		}}
	e.run(ctx)
	return err
}
