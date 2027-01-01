package websocket

import (
	"sync"
	"time"
)

// beats pings every connection with the same period at the same moment, so that a phone's radio
// wakes up once per period instead of once per connection.
type beats struct {
	sync.Mutex
	conns map[*connection]struct{}
	timer *time.Timer
}

var (
	beatsLock sync.Mutex
	allBeats  = map[time.Duration]*beats{}
)

func startHeartbeat(c *connection, period time.Duration) (stop func()) {
	beatsLock.Lock()
	b := allBeats[period]
	if b == nil {
		b = &beats{conns: map[*connection]struct{}{}}
		allBeats[period] = b
	}
	beatsLock.Unlock()
	b.Lock()
	defer b.Unlock()
	b.conns[c] = struct{}{}
	if b.timer == nil {
		b.timer = time.AfterFunc(period, func() { b.beat(period) })
	}
	return func() { b.remove(c) }
}

func (b *beats) remove(c *connection) {
	b.Lock()
	defer b.Unlock()
	delete(b.conns, c)
	if len(b.conns) == 0 && b.timer != nil {
		b.timer.Stop()
		b.timer = nil
	}
}

func (b *beats) beat(period time.Duration) {
	b.Lock()
	defer b.Unlock()
	if len(b.conns) == 0 {
		b.timer = nil
		return
	}
	for c := range b.conns {
		go func() { // a stuck connection must not hold the others
			if c.Ping() != nil {
				b.remove(c)
			}
		}()
	}
	b.timer = time.AfterFunc(period, func() { b.beat(period) })
}
