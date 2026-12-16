package main

import (
	"bufio"
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"testing"
	"time"
)

// Simulate a reader that accepts a request but never answers. The marker
// and this entire entry point exist only in the Go test runner.
func TestBusyParserFixture(t *testing.T) {
	if os.Getenv("REACH_TEST_BUSY_PARSER") != "yes" {
		t.Skip("child process only")
	}
	io.Copy(io.Discard, os.Stdin)
	os.Exit(0)
}

func TestCanceledPageReleasesReaderAndNextPageRecovers(t *testing.T) {
	// Bound even the failure mode so this test can never leave a hanging reader.
	parent, release := context.WithTimeout(context.Background(), 1200*time.Millisecond)
	defer release()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.CommandContext(parent, exe, "-test.run=^TestBusyParserFixture$")
	cmd.Env = append(os.Environ(), "REACH_TEST_BUSY_PARSER=yes")
	input, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	output, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	p := rustExtractor{ctx: parent, binary: parserPath(t), cmd: cmd, input: input, output: bufio.NewScanner(output)}
	defer p.close()
	short, cancel := context.WithTimeout(parent, 45*time.Millisecond)
	defer cancel()
	doc := page{Host: ifas, Kind: "ifas", HTML: syntheticUF(3), Roles: []string{"Professor"}}
	if _, err = p.parse(short, doc); !errors.Is(err, context.DeadlineExceeded) || p.cmd != nil || parent.Err() != nil {
		t.Fatal("blocked parser was not released on page timeout")
	}
	rows, err := p.parse(parent, doc)
	if err != nil || len(rows.Rows) != 3 {
		t.Fatal("later directory did not recover", err)
	}
}
