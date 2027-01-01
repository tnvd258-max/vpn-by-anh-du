package observatory

import (
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/xtls/xray-core/common/activity"
)

const (
	silence  = 4 * time.Second  // a request without any answer for this long is suspicious
	failGap  = 3 * time.Second  // at most one check per failGap after failed connections,
	quietGap = 20 * time.Second // and per quietGap for mere silence
	deadGap  = 5 * time.Second  // nothing is alive: look again, but only while the phone is used,
	deadLong = 20 * time.Second // and less often after a minute
)

func (o *Observer) isAdaptive() bool {
	return len(o.config.SubjectSelector) == 1 && o.config.SubjectSelector[0] == activity.Prefix
}

func autoIndex(tag string) int {
	n, err := strconv.Atoi(strings.TrimSuffix(strings.TrimPrefix(tag, activity.Prefix), "-"))
	if err != nil {
		return 1 << 30
	}
	return n
}

// scan probes every member at once and applies the answers as they come. When spare is set, that
// server gets a second chance first: while it still answers, nothing is switched.
func (o *Observer) scan(tags []string, spare string) {
	type answer struct {
		tag string
		r   *ProbeResult
	}
	ch := make(chan answer, len(tags))
	for _, t := range tags {
		go func() {
			r := o.probe(t)
			ch <- answer{t, &r}
		}()
	}
	var held []answer
	for range tags {
		a := <-ch
		if o.ctx.Err() != nil {
			return
		}
		if spare != "" {
			if a.tag != spare {
				held = append(held, a)
				continue
			}
			if a.r.Alive {
				o.updateStatusForResult(a.tag, a.r)
				return
			}
			spare = ""
			for _, h := range held {
				o.updateStatusForResult(h.tag, h.r)
			}
		}
		o.updateStatusForResult(a.tag, a.r)
	}
}

// inUse is the first member, by priority, that was alive when last probed: the one the balancers pick.
func (o *Observer) inUse(tags []string) string {
	o.statusLock.Lock()
	defer o.statusLock.Unlock()
	for _, t := range tags {
		if l := o.findStatusLocationLockHolderOnly(t); l != -1 && o.status[l].Alive {
			return t
		}
	}
	return ""
}

// adaptive scans the servers only when the one in use dies (the first one is checked once at start). In between it
// only listens: no probes, no timers while the phone is idle, and no way back to an earlier server.
func (o *Observer) adaptive() {
	dead, first := 0, true
	spare := ""
	for o.ctx.Err() == nil {
		tags := o.ohm.Select(o.config.SubjectSelector)
		o.clearRemovedOutbounds(tags)
		slices.SortFunc(tags, func(a, b string) int { return autoIndex(a) - autoIndex(b) })
		if first && len(tags) > 0 { // just connected: the chosen server answers, so leave the others alone
			r := o.probe(tags[0])
			if o.ctx.Err() != nil {
				return
			}
			o.updateStatusForResult(tags[0], &r)
		}
		if !first || o.inUse(tags) == "" {
			o.scan(tags, spare)
		}
		first = false
		cur := o.inUse(tags)
		activity.SetCurrent(cur)
		if cur == "" {
			gap := deadGap
			if dead++; dead > 10 {
				gap = deadLong
			}
			spare = ""
			if !o.sleep(gap) || !o.until(activity.Used()) {
				return
			}
			continue
		}
		dead = 0
		if !o.listen(cur) {
			return
		}
		spare = cur
	}
}

func (o *Observer) until(c <-chan struct{}) bool {
	select {
	case <-c:
		return true
	case <-o.ctx.Done():
		return false
	}
}

// listen returns true once cur no longer answers a probe, false when the observer is closed.
func (o *Observer) listen(cur string) bool {
	var checked time.Time
	for {
		gap := failGap
		select {
		case <-o.ctx.Done():
			return false
		case <-activity.Failed():
		case <-activity.Asked():
			timer := time.NewTimer(silence)
			select {
			case <-o.ctx.Done():
				timer.Stop()
				return false
			case <-activity.Failed():
				timer.Stop()
			case <-timer.C:
				if p := activity.Pending(); p == 0 {
					continue // answered
				} else if p < silence { // that one was, a newer one is waiting
					if !o.sleep(silence - p) {
						return false
					}
					if activity.Pending() < silence {
						continue
					}
				}
				gap = quietGap
			}
		}
		if wait := gap - time.Since(checked); wait > 0 {
			timer := time.NewTimer(wait)
			select {
			case <-o.ctx.Done():
				timer.Stop()
				return false
			case <-activity.Failed(): // no longer mere silence
				timer.Stop()
				if !o.sleep(failGap - time.Since(checked)) {
					return false
				}
				gap = failGap
			case <-timer.C:
			}
		}
		if gap == quietGap && activity.Pending() == 0 {
			continue
		}
		r := o.probe(cur)
		checked = time.Now()
		if !r.Alive {
			return o.ctx.Err() == nil
		}
		o.updateStatusForResult(cur, &r)
		activity.SetCurrent(cur)
	}
}
