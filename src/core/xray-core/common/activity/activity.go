// Package activity lets the auto-switch observer judge the server in use from the user's own
// traffic alone: as long as requests are answered, nothing is ever probed.
package activity

import (
	"sync/atomic"
	"time"
)

// Prefix marks the members of the app's automatic server switching: pg-auto-0-, pg-auto-1-, ...
const Prefix = "pg-auto-"

var (
	current atomic.Pointer[string]
	pending atomic.Int64 // since when a request has been waiting for an answer, 0 = none
	asked   = make(chan struct{}, 1)
	failed  = make(chan struct{}, 1)
	used    = make(chan struct{}, 1)
)

func signal(c chan struct{}) {
	select {
	case c <- struct{}{}:
	default:
	}
}

func drain(c chan struct{}) {
	select {
	case <-c:
	default:
	}
}

func isCurrent(tag string) bool {
	c := current.Load()
	return c != nil && *c != "" && *c == tag
}

// SetCurrent names the outbound to judge ("" = every member is dead) and forgets the past.
func SetCurrent(tag string) {
	current.Store(&tag)
	pending.Store(0)
	drain(asked)
	drain(failed)
	drain(used)
}

// Use records that somebody uses the proxy at all, through whatever outbound.
func Use() { signal(used) }

// Ask records that something was sent, or is about to be, through tag.
func Ask(tag string) {
	if pending.Load() == 0 && isCurrent(tag) && pending.CompareAndSwap(0, time.Now().UnixNano()) {
		signal(asked)
	}
}

// Answer records that data came back through tag.
func Answer(tag string) {
	if pending.Load() != 0 && isCurrent(tag) {
		pending.Store(0)
	}
}

// Fail records that a connection through tag failed.
func Fail(tag string) {
	if isCurrent(tag) {
		signal(failed)
	}
}

// Pending is how long the oldest unanswered request has been waiting, 0 when there is none.
func Pending() time.Duration {
	p := pending.Load()
	if p == 0 {
		return 0
	}
	return time.Since(time.Unix(0, p))
}

func Asked() <-chan struct{}  { return asked }
func Failed() <-chan struct{} { return failed }
func Used() <-chan struct{}   { return used }

// Counter feeds Ask and Answer from the byte counters that wrap every outbound connection.
type Counter struct {
	Tag  string
	Down bool
	Next interface{ Add(int64) int64 } // the regular statistics counter, may be nil
}

func (c *Counter) Value() int64    { return 0 }
func (c *Counter) Set(int64) int64 { return 0 }
func (c *Counter) Add(n int64) int64 {
	if n > 0 {
		if c.Down {
			Answer(c.Tag)
		} else {
			Ask(c.Tag)
		}
	}
	if c.Next != nil {
		return c.Next.Add(n)
	}
	return 0
}
