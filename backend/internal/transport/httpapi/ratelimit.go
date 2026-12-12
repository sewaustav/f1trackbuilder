package httpapi

import (
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

// rateLimiter is a small fixed-window limiter kept in memory. It is enough for
// a single API instance; a multi-instance deployment should move the counters
// to a shared store (Redis/Postgres) so limits apply across replicas.
type rateLimiter struct {
	mu          sync.Mutex
	window      time.Duration
	buckets     map[string]*rateLimitBucket
	lastCleanup time.Time
}

type rateLimitBucket struct {
	count int
	reset time.Time
}

func newRateLimiter(window time.Duration) *rateLimiter {
	if window <= 0 {
		window = time.Minute
	}
	return &rateLimiter{
		window:  window,
		buckets: make(map[string]*rateLimitBucket),
	}
}

// limit applies a per-IP fixed-window budget to an individual route. The
// bucket is shared by all routes that pass the same name, so login and
// registration draws from one auth budget.
func (h *Handler) limit(bucket string, perMinute int) gin.HandlerFunc {
	return func(c *gin.Context) {
		if h.limiter == nil || perMinute <= 0 || h.rateLimit.Disabled {
			c.Next()
			return
		}

		key := bucket + ":" + c.ClientIP()
		allowed, retryAfter := h.limiter.allow(key, perMinute, time.Now())
		if !allowed {
			seconds := int((retryAfter + time.Second - 1) / time.Second)
			if seconds < 1 {
				seconds = 1
			}
			c.Header("Retry-After", strconv.Itoa(seconds))
			apiError(
				c,
				http.StatusTooManyRequests,
				"rate_limited",
				"too many requests, try again later",
			)
			c.Abort()
			return
		}
		c.Next()
	}
}

func (l *rateLimiter) allow(key string, limit int, now time.Time) (bool, time.Duration) {
	if limit <= 0 {
		return true, 0
	}

	l.mu.Lock()
	defer l.mu.Unlock()

	// Purge expired buckets once per window instead of keeping IPs forever.
	if l.lastCleanup.IsZero() || now.Sub(l.lastCleanup) >= l.window {
		for bucketKey, bucket := range l.buckets {
			if !now.Before(bucket.reset) {
				delete(l.buckets, bucketKey)
			}
		}
		l.lastCleanup = now
	}

	bucket := l.buckets[key]
	if bucket == nil || !now.Before(bucket.reset) {
		bucket = &rateLimitBucket{reset: now.Add(l.window)}
		l.buckets[key] = bucket
	}
	bucket.count++
	if bucket.count > limit {
		return false, bucket.reset.Sub(now)
	}
	return true, 0
}
