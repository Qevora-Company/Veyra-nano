/* Android 8 has these system calls, but its C library does not have the functions. */
#define _GNU_SOURCE 1
#include <sys/random.h>
#include <sys/syscall.h>
#include <time.h>
#include <unistd.h>
static inline ssize_t veyra_random(void *out, size_t n, unsigned flags) { return syscall(SYS_getrandom, out, n, flags); }
static inline int veyra_time(struct timespec *t, int base) { return clock_gettime(CLOCK_REALTIME, t) ? 0 : base; }
#undef TIME_UTC
#define TIME_UTC 1
#define getrandom veyra_random
#define timespec_get veyra_time
