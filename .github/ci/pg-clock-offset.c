/*
 * Opt-in test clock sweep (test/fake-clock.ts): move a disposable CI PostgreSQL server's WALL CLOCK by a whole
 * number of seconds, and nothing else.
 *
 * Preloaded (LD_PRELOAD) only into the running server by .github/ci/postgres.sh when AIHR_TEST_FAKE_TODAY is set;
 * never built or loaded otherwise. AIHR_PG_CLOCK_OFFSET_SECONDS holds the offset (whole days, may be negative).
 *
 * Why not libfaketime: under it the server's lock_timeout and statement_timeout never fired (sweep 46480774383:
 * every bounded Access wait hung to the 30 s test timeout or never refused). libfaketime also intercepts timers,
 * sleeps, poll/epoll and stat. This shim adds the offset to the three realtime reads PostgreSQL uses for now(),
 * current_date and log/start stamps, and leaves timers, sleeps and CLOCK_MONOTONIC exactly as they are.
 */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdlib.h>
#include <sys/time.h>
#include <time.h>

static int offset_ready;
static long long offset_seconds;

static long long offset(void) {
  if (!offset_ready) {
    const char *value = getenv("AIHR_PG_CLOCK_OFFSET_SECONDS");
    offset_seconds = value ? atoll(value) : 0;
    offset_ready = 1;
  }
  return offset_seconds;
}

/* glibc declares `now` nonnull for both, so it is not re-checked here (-Wnonnull-compare). */
static int (*real_clock_gettime)(clockid_t, struct timespec *);
static int (*real_gettimeofday)(struct timeval *restrict, void *restrict);

int clock_gettime(clockid_t clock, struct timespec *now) {
  if (!real_clock_gettime) real_clock_gettime = dlsym(RTLD_NEXT, "clock_gettime");
  int result = real_clock_gettime(clock, now);
  if (result == 0 && (clock == CLOCK_REALTIME || clock == CLOCK_REALTIME_COARSE)) now->tv_sec += offset();
  return result;
}

int gettimeofday(struct timeval *restrict now, void *restrict zone) {
  if (!real_gettimeofday) real_gettimeofday = dlsym(RTLD_NEXT, "gettimeofday");
  int result = real_gettimeofday(now, zone);
  if (result == 0) now->tv_sec += offset();
  return result;
}

time_t time(time_t *out) {
  struct timespec now;
  if (clock_gettime(CLOCK_REALTIME, &now) != 0) return (time_t)-1;
  if (out) *out = now.tv_sec;
  return now.tv_sec;
}
