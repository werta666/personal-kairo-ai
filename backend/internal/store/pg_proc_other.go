//go:build !windows

package store

import "os/exec"

func configureSilentCmd(_ *exec.Cmd) {}

type processJob struct{}

func newProcessJob() (*processJob, error) { return &processJob{}, nil }
func (j *processJob) Assign(_ int) error { return nil }
func (j *processJob) Close()             {}
