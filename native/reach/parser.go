package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os/exec"
	"sync"
	"time"
)

type page struct {
	HTML   string   `json:"html"`
	Host   string   `json:"host"`
	Name   string   `json:"name"`
	Org    string   `json:"org"`
	Kind   string   `json:"kind"`
	Roles  []string `json:"roles"`
	Layout *layout  `json:"layout,omitempty"`
}
type record struct {
	Name           string
	Email          string
	Role           string
	RoleConfirmed  bool
	EmailConfirmed bool
	Text           string
	Specialty      string
}
type extraction struct {
	Rows       []record
	More       bool
	Recognized bool
}

type extractor interface {
	parse(context.Context, page) (*extraction, error)
}

// One native parser per search. Start it lazily on cache misses. The parent owns
// stdin, so early cancellation (including desktop exit) also closes the parser.
type rustExtractor struct {
	ctx    context.Context
	binary string
	mu     sync.Mutex
	cmd    *exec.Cmd
	input  io.WriteCloser
	output *bufio.Scanner
}

var errParser = errors.New("local page reader unavailable")

func (p *rustExtractor) parse(ctx context.Context, doc page) (*extraction, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if p.cmd == nil {
		cmd := exec.CommandContext(p.ctx, p.binary)
		cmd.Env = []string{}
		input, err := cmd.StdinPipe()
		if err != nil {
			return nil, errParser
		}
		output, err := cmd.StdoutPipe()
		if err != nil {
			input.Close()
			return nil, errParser
		}
		if err = cmd.Start(); err != nil {
			input.Close()
			output.Close()
			return nil, errParser
		}
		p.cmd = cmd
		p.input = input
		p.output = bufio.NewScanner(output)
		p.output.Buffer(make([]byte, 64<<10), 12<<20)
	}
	// Do not let a single pathological document monopolize the shared
	// reader for the whole search. Capture this process, never its replacement.
	attempt, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	proc := p.cmd.Process
	stop := context.AfterFunc(attempt, func() { _ = proc.Kill() })
	ok := json.NewEncoder(p.input).Encode(doc) == nil && p.output.Scan()
	var records extraction
	if !stop() || !ok || json.Unmarshal(p.output.Bytes(), &records) != nil {
		_ = proc.Kill()
		p.closeLocked()
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, errParser
	}
	if !records.Recognized {
		return nil, errSource
	}
	return &records, nil
}
func (p *rustExtractor) close() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.closeLocked()
}
func (p *rustExtractor) closeLocked() {
	if p.cmd != nil {
		p.input.Close()
		p.cmd.Wait()
		p.cmd = nil
		p.output = nil
		p.input = nil
	}
}
