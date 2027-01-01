/* Minimal Qore runtime, compiled and linked into every program. */
#if defined(__linux__) && !defined(_GNU_SOURCE)
#define _GNU_SOURCE 1 /* mremap */
#endif
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#if defined(__linux__) && defined(__LP64__)
#include <sys/mman.h>
#endif

/* Release builds compile this file together with the program, where the short
 * append path is worth copying into every caller. */
#define QORE_INLINE static inline __attribute__((always_inline))
#define QORE_COLD __attribute__((cold, noinline))

/* Variables that each thread of a program with tasks has for itself. */
#ifdef QORE_THREADS
#define QORE_LOCAL static _Thread_local
#else
#define QORE_LOCAL static
#endif

/* Decimal digits of v, written to end at `end`. Returns the first one. */
static char *format_int(char *end, int64_t v) {
    static const char pairs[] =
        "0001020304050607080910111213141516171819202122232425262728293031323334353637383940414243444546474849"
        "5051525354555657585960616263646566676869707172737475767778798081828384858687888990919293949596979899";
    uint64_t rest = v < 0 ? 0 - (uint64_t)v : (uint64_t)v;
    while (rest >= 100) {
        end -= 2;
        memcpy(end, pairs + rest % 100 * 2, 2);
        rest /= 100;
    }
    if (rest >= 10) {
        end -= 2;
        memcpy(end, pairs + rest * 2, 2);
    } else {
        *--end = (char)('0' + rest);
    }
    if (v < 0) *--end = '-';
    return end;
}

/* Layout of string literals emitted by the compiler. */
typedef struct {
    uint64_t len;
    char data[];
} qore_str;

#ifdef QORE_THREADS
/* Each thread collects its line, so that the lines of two threads never mix. */
QORE_LOCAL struct {
    char *p;
    size_t n, cap;
} line;

static void line_flush(void) {
    if (line.n) fwrite(line.p, 1, line.n, stdout);
    line.n = 0;
}

static void out_bytes(const void *p, size_t n) {
    if (line.cap - line.n < n) {
        size_t cap = line.cap ? line.cap : 256;
        while (cap - line.n < n) cap *= 2;
        char *more = (char *)realloc(line.p, cap);
        if (!more) {
            line_flush();
            fwrite(p, 1, n, stdout);
            return;
        }
        line.p = more;
        line.cap = cap;
    }
    if (n) memcpy(line.p + line.n, p, n);
    line.n += n;
}

static void newline_if(int64_t newline) {
    if (!newline) return;
    out_bytes("\n", 1);
    line_flush();
}
#else
static void line_flush(void) {}

static void out_bytes(const void *p, size_t n) { fwrite(p, 1, n, stdout); }

static void newline_if(int64_t newline) {
    if (newline) putchar('\n');
}
#endif

void qore_print_int(int64_t v, int64_t newline) {
    char buf[24], *end = buf + sizeof buf, *first = format_int(end, v);
    out_bytes(first, (size_t)(end - first));
    newline_if(newline);
}

/* Fixed notation of the largest double needs 309 digits before the point. */
#define FLOAT_BYTES 352

static void special_float(char *buf, double v) {
    strcpy(buf, v != v ? "nan" : v > 0 ? "inf" : "-inf");
}

/* Numbers of everyday size with few decimals: the first number of decimals
 * that reads back as the same value. Both sides of the division are exact, so
 * its result is what reading the digits gives. */
static int short_float(char *buf, double v) {
    static const double scales[] = {1, 10, 100, 1000, 10000, 100000, 1000000};
    double size = v < 0 ? -v : v;
    if (!(size >= 0.001 && size < 1e9)) return 0;
    for (int decimals = 0; decimals < 7; decimals++) {
        int64_t n = (int64_t)(size * scales[decimals] + 0.5);
        if ((double)n / scales[decimals] != size) continue;
        if (!decimals) n *= 10, decimals = 1;
        char digits[24], *end = digits + sizeof digits, *first = format_int(end, n);
        while (end - first <= decimals) *--first = '0';
        if (v < 0) *buf++ = '-';
        size_t whole = (size_t)(end - first) - (size_t)decimals;
        memcpy(buf, first, whole);
        buf[whole] = '.';
        memcpy(buf + whole + 1, first + whole, (size_t)decimals);
        buf[whole + 1 + (size_t)decimals] = 0;
        return 1;
    }
    return 0;
}

static void format_float(char *buf, double v) {
    if (v - v != 0) {
        special_float(buf, v);
    } else if (!short_float(buf, v)) {
        /* Fewest digits that read back as the same value. */
        int decimals = 0;
        while (decimals < 17) {
            snprintf(buf, FLOAT_BYTES, "%.*e", decimals, v);
            if (strtod(buf, NULL) == v) break;
            decimals++;
        }
        /* Everyday sizes are written without an exponent. */
        int exponent = atoi(strchr(buf, 'e') + 1);
        if (exponent >= -5 && exponent < 16) {
            decimals = decimals > exponent ? decimals - exponent : 0;
            snprintf(buf, FLOAT_BYTES, "%.*f", decimals, v);
            if (!decimals) strcat(buf, ".0");
        }
    }
}

static void format_fixed(char *buf, double v, int64_t decimals) {
    if (v - v != 0) {
        special_float(buf, v);
    } else {
        snprintf(buf, FLOAT_BYTES, "%.*f", (int)decimals, v);
    }
}

void qore_print_float(double v, int64_t newline) {
    char buf[FLOAT_BYTES];
    format_float(buf, v);
    out_bytes(buf, strlen(buf));
    newline_if(newline);
}

void qore_print_fixed(double v, int64_t decimals) {
    char buf[FLOAT_BYTES];
    format_fixed(buf, v, decimals);
    out_bytes(buf, strlen(buf));
}

void qore_print_bool(int64_t v, int64_t newline) {
    out_bytes(v ? "true" : "false", v ? 4 : 5);
    newline_if(newline);
}

void qore_print_str(const qore_str *s, int64_t newline) {
    out_bytes(s->data, (size_t)s->len);
    newline_if(newline);
}

int64_t qore_str_eq(const qore_str *a, const qore_str *b) {
    return a->len == b->len && memcmp(a->data, b->data, (size_t)a->len) == 0;
}

void qore_copy(void *dst, const void *src, int64_t words) {
    memmove(dst, src, (size_t)words * 8);
}

void qore_fill(int64_t *dst, int64_t value, int64_t count) {
    for (int64_t i = 0; i < count; i++) dst[i] = value;
}

/* Both sides of a failed comparison, shown below the panic message. */
QORE_LOCAL struct {
    enum { NOTE_NONE, NOTE_INT, NOTE_FLOAT, NOTE_BOOL, NOTE_STR } kind;
    int64_t integer;
    double real;
    const char *data;
    size_t len;
} notes[2];

void qore_note_int(int64_t v, int64_t side) {
    notes[side].kind = NOTE_INT;
    notes[side].integer = v;
}

void qore_note_float(double v, int64_t side) {
    notes[side].kind = NOTE_FLOAT;
    notes[side].real = v;
}

void qore_note_bool(int64_t v, int64_t side) {
    notes[side].kind = NOTE_BOOL;
    notes[side].integer = v;
}

void qore_note_str(const qore_str *s, int64_t side) {
    notes[side].kind = NOTE_STR;
    notes[side].data = s->data;
    notes[side].len = (size_t)s->len;
}

static void print_notes(void) {
    for (int side = 0; side < 2; side++) {
        char buf[FLOAT_BYTES];
        if (notes[side].kind == NOTE_NONE) continue;
        fputs(side ? "  right: " : "  left:  ", stderr);
        switch (notes[side].kind) {
        case NOTE_INT: fprintf(stderr, "%lld", (long long)notes[side].integer); break;
        case NOTE_FLOAT: format_float(buf, notes[side].real); fputs(buf, stderr); break;
        case NOTE_BOOL: fputs(notes[side].integer ? "true" : "false", stderr); break;
        default:
            fputc('"', stderr);
            if (notes[side].len) fwrite(notes[side].data, 1, notes[side].len, stderr);
            fputc('"', stderr);
        }
        fputc('\n', stderr);
    }
}

/* Last words of a part of the runtime that others are waiting for. */
static void (*qore_on_fail)(void);

#ifdef QORE_THREADS
/* Returns only in the first thread that panics. */
static void fail_alone(void);
#endif

static void fail(const char *message, size_t len, const qore_str *at) {
#ifdef QORE_THREADS
    fail_alone();
#endif
    line_flush();
    void (*last)(void) = qore_on_fail;
    qore_on_fail = 0;
    if (last) last();
    fflush(stdout);
    fputs("qore panic: ", stderr);
    fwrite(message, 1, len, stderr);
    fputs(" at ", stderr);
    fwrite(at->data, 1, (size_t)at->len, stderr);
    fputc('\n', stderr);
    print_notes();
    exit(101);
}

void qore_panic(const qore_str *message, const qore_str *at) {
    fail(message->data, (size_t)message->len, at);
}

/* Failed compiler-inserted checks. Codes match the backend's `Check` enum. */
QORE_COLD void qore_trap(int64_t code, const qore_str *at) {
    static const char *const messages[] = {
        "integer overflow",
        "division by zero",
        "array index out of bounds",
        "float cannot be converted to int",
        "shift count must be 0..63",
        "vector index out of bounds",
        "pop from empty vector",
    };
    const char *m = messages[code];
    fail(m, strlen(m), at);
}

/* Which test `qore test` wants this process to run. */
int64_t qore_test_index(void) {
    const char *s = getenv("QORE_TEST");
    return s ? strtoll(s, NULL, 10) : -1;
}

extern int64_t qore_main(void);

#ifdef _WIN32
__declspec(dllimport) unsigned int __stdcall GetConsoleOutputCP(void);
__declspec(dllimport) int __stdcall SetConsoleOutputCP(unsigned int);
static unsigned int old_page;
static void restore_page(void) { SetConsoleOutputCP(old_page); }

/* Text is UTF-8. Leave the console as it was afterwards. */
static void console(void) {
    old_page = GetConsoleOutputCP();
    if (old_page && old_page != 65001 && SetConsoleOutputCP(65001)) atexit(restore_page);
}
#else
static void console(void) {}
#endif

/* What the program was started with. */
static int arg_count;
static char **arg_values;

int main(int argc, char **argv) {
    arg_count = argc;
    arg_values = argv;
    (void)arg_count, (void)arg_values;
    console();
    int64_t status = qore_main();
    line_flush();
    fflush(stdout);
    return (int)status;
}

/* Scoped heap owners. One element is one byte for text and vec[bool], eight
 * bytes for other scalars, and the size of the element for structs, arrays
 * and enums.
 * Accounting includes allocated capacity and headers, not allocator metadata. */
typedef struct qore_heap {
    size_t len, cap, width;
    unsigned char *data;
} qore_heap;

/* The compiler reads and writes these fields directly. Keep the offsets in
 * step with the backend's `heap` module. */
_Static_assert(offsetof(qore_heap, len) == 0 && offsetof(qore_heap, cap) == 8 &&
                   offsetof(qore_heap, data) == 24 && sizeof(size_t) == 8,
               "heap header layout must match the compiler");

#define QORE_HEAP_LIMIT ((size_t)1024 * 1024 * 1024)
#define QORE_OBJECT_LIMIT ((size_t)256 * 1024 * 1024)
/* Negative in a thread that drops more than it made: values move between
 * threads with their memory. */
QORE_LOCAL int64_t heap_bytes;

static void heap_fail(const char *message, const qore_str *at) {
    fail(message, strlen(message), at);
}

static void count_header(const qore_str *at) {
    if (heap_bytes > (int64_t)(QORE_HEAP_LIMIT - sizeof(qore_heap)))
        heap_fail("heap allocation limit exceeded", at);
    heap_bytes += (int64_t)sizeof(qore_heap);
}

/* Small pieces of memory that were freed, by size. Programs that build many short
 * texts get them back from here in a few instructions. Kept few, so that a
 * program returns most of its memory. */
#if defined(__SANITIZE_ADDRESS__)
#define QORE_KEEP 0 /* so that the sanitizer sees every use after a free */
#elif defined(__has_feature)
#if __has_feature(address_sanitizer)
#define QORE_KEEP 0
#endif
#endif
#ifndef QORE_KEEP
#define QORE_KEEP 64
#endif
#define QORE_SMALL ((size_t)256)
QORE_LOCAL struct {
    void *first;
    size_t count;
} pieces[QORE_SMALL / 8 + 1];

QORE_INLINE void *piece_new(size_t size) {
    if (size <= QORE_SMALL && size % 8 == 0 && pieces[size / 8].first) {
        void *p = pieces[size / 8].first;
        memcpy(&pieces[size / 8].first, p, sizeof(void *));
        pieces[size / 8].count--;
        return p;
    }
    return malloc(size);
}

QORE_INLINE void piece_free(void *p, size_t size) {
    if (p && size <= QORE_SMALL && size % 8 == 0 && size && pieces[size / 8].count + 1 <= QORE_KEEP) {
        memcpy(p, &pieces[size / 8].first, sizeof(void *));
        pieces[size / 8].first = p;
        pieces[size / 8].count++;
        return;
    }
    free(p);
}

static unsigned char *piece_resize(unsigned char *old, size_t old_size, size_t size) {
    if (size > QORE_SMALL && old_size > QORE_SMALL) return (unsigned char *)realloc(old, size);
    unsigned char *p = (unsigned char *)piece_new(size);
    if (!p) return NULL;
    if (old_size) memcpy(p, old, old_size < size ? old_size : size);
    piece_free(old, old_size);
    return p;
}

/* Element storage of `size` bytes. */
#if defined(__linux__) && defined(__LP64__)
/* From this size on, storage lies in a mapping of its own that starts at a huge
 * page boundary and asks for huge pages, which makes access in random order much
 * cheaper. It grows by moving page tables, not bytes. */
#define QORE_LARGE ((size_t)2 * 1024 * 1024)

/* Elements start at a different offset in each mapping. If all lists started at
 * the same one, equal indexes in two lists would compete for the same place in
 * the processor's caches. */
#define QORE_SHIFT ((size_t)4096 + 256)
#define QORE_SHIFTS 16

/* The last large mapping that was freed, so a loop that makes and drops a big
 * list does not return its memory to the system every time. */
QORE_LOCAL unsigned char *spare;
QORE_LOCAL size_t spare_size;

static size_t large_offset(const unsigned char *p) { return (uintptr_t)p & (QORE_LARGE - 1); }

/* The whole mapping behind `size` bytes that start at `offset`. */
static size_t mapped_size(size_t offset, size_t size) {
    const size_t page = 64 * 1024; /* the largest page size in common use */
    return (offset + size + page - 1) & ~(page - 1);
}

static void storage_free(unsigned char *p, size_t size) {
    if (size < QORE_LARGE) {
        piece_free(p, size);
        return;
    }
    size = mapped_size(large_offset(p), size);
    p -= large_offset(p);
    if (size > spare_size) {
        unsigned char *smaller = spare;
        size_t smaller_size = spare_size;
        spare = p;
        spare_size = size;
        p = smaller;
        size = smaller_size;
    }
    if (size) munmap(p, size);
}

static QORE_COLD unsigned char *large_storage(unsigned char *old, size_t old_size, size_t size) {
    QORE_LOCAL size_t count;
    int moves = old_size >= QORE_LARGE;
    size_t offset = moves ? large_offset(old) : count++ % QORE_SHIFTS * QORE_SHIFT;
    unsigned char *p;
    size = mapped_size(offset, size);
    if (!moves && spare_size >= size) {
        p = spare;
        if (spare_size > size) munmap(p + size, spare_size - size);
        spare = NULL;
        spare_size = 0;
    } else {
        size_t room = size + QORE_LARGE;
        void *map = mmap(NULL, room, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
        if (map == MAP_FAILED) return NULL;
        size_t before = (0 - (uintptr_t)map) & (QORE_LARGE - 1);
        p = (unsigned char *)map + before;
        if (before) munmap(map, before);
        munmap(p + size, QORE_LARGE - before);
        if (moves &&
            mremap(old - offset, mapped_size(offset, old_size), size, MREMAP_MAYMOVE | MREMAP_FIXED, p) == MAP_FAILED) {
            munmap(p, size);
            return NULL;
        }
        madvise(p, size, MADV_HUGEPAGE); /* only advice: it may fail */
    }
    p += offset;
    if (!moves) {
        if (old_size) memcpy(p, old, old_size);
        piece_free(old, old_size);
    }
    return p;
}

static unsigned char *storage_resize(unsigned char *old, size_t old_size, size_t size) {
    if (size >= QORE_LARGE) return large_storage(old, old_size, size);
    return piece_resize(old, old_size, size);
}
#else
static void storage_free(unsigned char *p, size_t size) {
    piece_free(p, size);
}

static unsigned char *storage_resize(unsigned char *old, size_t old_size, size_t size) {
    return piece_resize(old, old_size, size);
}
#endif

/* `malloc` tells the compiler that nothing else leads to the new header, so an
 * append can keep the length in a register. Not inlined, where that would hold
 * for `pieces` as well. */
__attribute__((malloc, noinline)) static qore_heap *heap_create(size_t width, const qore_str *at) {
    count_header(at);
    qore_heap *h = (qore_heap *)piece_new(sizeof *h);
    if (!h) heap_fail("heap allocation failed", at);
    *h = (qore_heap){.width = width};
    return h;
}

static QORE_COLD void grow_elements(qore_heap *h, size_t need, const qore_str *at) {
    size_t max = QORE_OBJECT_LIMIT / h->width;
    if (need > max) heap_fail("heap object capacity limit exceeded", at);
    /* Room for a short text at once: most grow a few times otherwise. */
    size_t cap = h->cap ? h->cap : h->width == 1 ? 32 : 8;
    while (cap < need) {
        if (cap > max / 2) { cap = max; break; }
        cap *= 2;
    }
    size_t delta = (cap - h->cap) * h->width;
    if ((int64_t)delta > (int64_t)QORE_HEAP_LIMIT - heap_bytes) {
        cap = need;
        delta = (cap - h->cap) * h->width;
        if ((int64_t)delta > (int64_t)QORE_HEAP_LIMIT - heap_bytes)
            heap_fail("heap allocation limit exceeded", at);
    }
    unsigned char *p = storage_resize(h->data, h->cap * h->width, cap * h->width);
    if (!p) heap_fail("heap allocation failed", at);
    h->data = p;
    h->cap = cap;
    heap_bytes += (int64_t)delta;
}

/* Capacity never exceeds the object limit, so the common case is one compare. */
static inline void reserve_elements(qore_heap *h, size_t need, const qore_str *at) {
    if (need > h->cap) grow_elements(h, need, at);
}

qore_heap *qore_vec_new(int64_t width, const qore_str *at) {
    return heap_create((size_t)width, at);
}

void qore_heap_drop(qore_heap *h) {
    if (!h) return;
    heap_bytes -= (int64_t)(sizeof *h + h->cap * h->width);
    storage_free(h->data, h->cap * h->width);
    piece_free(h, sizeof *h);
}

qore_heap *qore_heap_clone(const qore_heap *h, const qore_str *at) {
    qore_heap *copy = heap_create(h->width, at);
    reserve_elements(copy, h->len, at);
    if (h->len) memcpy(copy->data, h->data, h->len * h->width);
    copy->len = h->len;
    return copy;
}

int64_t qore_heap_bytes(void) { return heap_bytes; }

void qore_heap_reserve(qore_heap *h, int64_t count, const qore_str *at) {
    if (count < 0 || (uint64_t)count > QORE_OBJECT_LIMIT / h->width)
        heap_fail("heap object capacity limit exceeded", at);
    reserve_elements(h, (size_t)count, at);
}

/* Out-of-line growth path of a push; element access is compiled inline. */
QORE_COLD void qore_vec_grow(qore_heap *h, const qore_str *at) {
    reserve_elements(h, h->len + 1, at);
}

/* Appends are often a few bytes, where a memcpy call costs more than the copy.
 * Each branch reads all of its input before writing, so ranges may overlap. */
QORE_INLINE void copy_bytes(unsigned char *dst, const unsigned char *src, size_t n) {
    if (n > 16) {
        memmove(dst, src, n);
    } else if (n >= 8) {
        uint64_t a, b;
        memcpy(&a, src, 8);
        memcpy(&b, src + n - 8, 8);
        memcpy(dst, &a, 8);
        memcpy(dst + n - 8, &b, 8);
    } else if (n >= 4) {
        uint32_t a, b;
        memcpy(&a, src, 4);
        memcpy(&b, src + n - 4, 4);
        memcpy(dst, &a, 4);
        memcpy(dst + n - 4, &b, 4);
    } else if (n) {
        unsigned char a = src[0], b = src[n / 2], c = src[n - 1];
        dst[0] = a;
        dst[n / 2] = b;
        dst[n - 1] = c;
    }
}

QORE_INLINE void append_chars(qore_heap *h, const char *data, size_t n, const qore_str *at) {
    if (n > QORE_OBJECT_LIMIT - h->len)
        heap_fail("heap object capacity limit exceeded", at);
    reserve_elements(h, h->len + n, at);
    copy_bytes(h->data + h->len, (const unsigned char *)data, n);
    h->len += n;
}

void qore_text_append(qore_heap *h, const qore_str *s, const qore_str *at) {
    append_chars(h, s->data, (size_t)s->len, at);
}

qore_heap *qore_text_new(const qore_str *s, const qore_str *at) {
    qore_heap *h = heap_create(1, at);
    qore_text_append(h, s, at);
    return h;
}

void qore_text_append_text(qore_heap *h, const qore_heap *other, const qore_str *at) {
    size_t n = other->len;
    if (n > QORE_OBJECT_LIMIT - h->len)
        heap_fail("heap object capacity limit exceeded", at);
    reserve_elements(h, h->len + n, at);
    /* May append to itself, including after realloc: read other->data only
       after growing the buffer. */
    copy_bytes(h->data + h->len, other->data, n);
    h->len += n;
}

void qore_text_append_int(qore_heap *h, int64_t v, const qore_str *at) {
    char buf[24], *end = buf + sizeof buf, *first = format_int(end, v);
    append_chars(h, first, (size_t)(end - first), at);
}

void qore_text_append_float(qore_heap *h, double v, const qore_str *at) {
    char buf[FLOAT_BYTES];
    format_float(buf, v);
    append_chars(h, buf, strlen(buf), at);
}

void qore_text_append_fixed(qore_heap *h, double v, int64_t decimals, const qore_str *at) {
    char buf[FLOAT_BYTES];
    format_fixed(buf, v, decimals);
    append_chars(h, buf, strlen(buf), at);
}

void qore_text_append_bool(qore_heap *h, int64_t v, const qore_str *at) {
    append_chars(h, v ? "true" : "false", v ? 4 : 5, at);
}

int64_t qore_text_eq_text(const qore_heap *a, const qore_heap *b) {
    return a->len == b->len && (!a->len || memcmp(a->data, b->data, a->len) == 0);
}

void qore_note_text(const qore_heap *h, int64_t side) {
    notes[side].kind = NOTE_STR;
    notes[side].data = (const char *)h->data;
    notes[side].len = h->len;
}

void qore_panic_text(const qore_heap *message, const qore_str *at) {
    fail(message->len ? (const char *)message->data : "", message->len, at);
}

int64_t qore_text_eq(const qore_heap *h, const qore_str *s) {
    return h->len == s->len && (!h->len || memcmp(h->data, s->data, h->len) == 0);
}

void qore_print_text(const qore_heap *h, int64_t newline) {
    if (h->len) out_bytes(h->data, h->len);
    newline_if(newline);
}
/* The part of Qore's library that is not needed by every program: text, JSON,
 * files, the clock, random numbers and the key-value store. Compiled together
 * with qore_rt.c, and only into programs that use it.
 *
 * `crates/qore_sema/src/library.rs` declares these functions. A `str`
 * parameter is a pointer and a flag that says whether it is a `text`. Every
 * function ends with the place of the call, for panics. */
#include <errno.h>
#include <stdbool.h>
#include <sys/stat.h>
#include <time.h>
#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <shellapi.h>
#include <io.h>
#ifndef S_IFMT
#define S_IFMT _S_IFMT
#define S_IFREG _S_IFREG
#define S_IFDIR _S_IFDIR
#endif
#else
#include <fcntl.h>
#include <unistd.h>
#endif

typedef struct {
    const char *p;
    size_t n;
} view;

#define STR(name) const void *name, int64_t name##_is_text
#define VIEW(name) view_of(name, name##_is_text)
#define AT const qore_str *at
/* The server and the store belong to the first thread. */
#ifdef QORE_THREADS
#define QORE_LIBRARY 1
QORE_LOCAL bool in_task;
#define FIRST_THREAD(at) \
    if (in_task) fail_in_task(at)
static void fail_in_task(const qore_str *at) {
    static const char message[] = "`web::` and `db::` work only outside of tasks; return a value from the task instead";
    fail(message, sizeof message - 1, at);
}
#else
#define FIRST_THREAD(at) (void)at
#endif
#define LIT(s) ((view){"" s, sizeof(s) - 1})

static view view_of(const void *p, int64_t is_text) {
    if (is_text) {
        const qore_heap *h = p;
        return (view){h->len ? (const char *)h->data : "", h->len};
    }
    const qore_str *s = p;
    return (view){s->data, (size_t)s->len};
}

static bool same(view a, view b) {
    return a.n == b.n && memcmp(a.p, b.p, a.n) == 0;
}

static qore_heap *new_text(view v, AT) {
    qore_heap *h = heap_create(1, at);
    if (v.n) append_chars(h, v.p, v.n, at);
    return h;
}

static void append_view(qore_heap *h, view v, AT) {
    if (v.n) append_chars(h, v.p, v.n, at);
}

/* A panic that names what it was about. */
static QORE_COLD void fail_about(const char *message, view about, const char *reason, AT) {
    char text[600];
    int n = snprintf(text, sizeof text, "%s `%.*s`%s%s", message, (int)(about.n < 300 ? about.n : 300), about.p,
                     reason ? ": " : "", reason ? reason : "");
    fail(text, (size_t)(n < (int)sizeof text ? n : (int)sizeof text - 1), at);
}

static QORE_COLD void fail_with(const char *message, AT) {
    fail(message, strlen(message), at);
}

/* A growing buffer of the library's own, which does not count as program
 * memory. */
typedef struct {
    char *p;
    size_t n, cap;
} buf;

static QORE_COLD void out_of_memory(void) {
    fflush(stdout);
    fputs("qore panic: out of memory\n", stderr);
    exit(101);
}

static void *must(void *p) {
    if (!p) out_of_memory();
    return p;
}

static char *room(buf *b, size_t more) {
    if (b->cap - b->n < more) {
        size_t cap = b->cap ? b->cap : 256;
        while (cap - b->n < more) cap *= 2;
        b->p = must(realloc(b->p, cap));
        b->cap = cap;
    }
    return b->p + b->n;
}

static void put(buf *b, const void *p, size_t n) {
    if (!n) return;
    memcpy(room(b, n), p, n);
    b->n += n;
}

static void put_view(buf *b, view v) {
    put(b, v.p, v.n);
}

static void put_int(buf *b, int64_t v) {
    char digits[24], *end = digits + sizeof digits, *first = format_int(end, v);
    put(b, first, (size_t)(end - first));
}

/* `v` with a zero at the end, to be freed. */
static char *c_string(view v) {
    char *s = must(malloc(v.n + 1));
    memcpy(s, v.p, v.n);
    s[v.n] = 0;
    return s;
}

/* ----- names of files -----
 *
 * They are UTF-8 everywhere. Windows wants them wide. */

#ifdef _WIN32
typedef struct _stat64 file_info;

/* `s` as Windows writes it, to be freed. */
static wchar_t *wide(const char *s) {
    int n = MultiByteToWideChar(CP_UTF8, 0, s, -1, NULL, 0);
    wchar_t *w = must(malloc((size_t)(n < 1 ? 1 : n) * sizeof *w));
    w[0] = 0;
    MultiByteToWideChar(CP_UTF8, 0, s, -1, w, n);
    return w;
}

static void put_wide(buf *b, const wchar_t *w) {
    int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, NULL, 0, NULL, NULL);
    if (n < 2) return;
    WideCharToMultiByte(CP_UTF8, 0, w, -1, room(b, (size_t)n), n, NULL, NULL);
    b->n += (size_t)n - 1;
}

static FILE *open_file(const char *path, const char *mode) {
    wchar_t *p = wide(path), *m = wide(mode);
    FILE *f = _wfopen(p, m);
    free(p);
    free(m);
    return f;
}

static bool find_file(const char *path, file_info *info) {
    wchar_t *p = wide(path);
    int result = _wstat64(p, info);
    free(p);
    return result == 0;
}

static bool move_file(const char *from, const char *to) {
    wchar_t *a = wide(from), *b = wide(to);
    bool fine = MoveFileExW(a, b, MOVEFILE_REPLACE_EXISTING) != 0;
    if (!fine) errno = EACCES;
    free(a);
    free(b);
    return fine;
}
#else
typedef struct stat file_info;

static FILE *open_file(const char *path, const char *mode) {
#ifdef __GLIBC__
    char with[8]; /* so that started programs do not inherit it */
    snprintf(with, sizeof with, "%se", mode);
    mode = with;
#endif
    return fopen(path, mode);
}

static bool find_file(const char *path, file_info *info) {
    return stat(path, info) == 0;
}

static bool move_file(const char *from, const char *to) {
    return rename(from, to) == 0;
}
#endif

/* ----- text ----- */

static const char *find_bytes(view in, view what) {
    if (!what.n) return in.p;
    if (in.n < what.n) return NULL;
    const char *p = in.p, *last = in.p + (in.n - what.n);
    while (p <= last && (p = memchr(p, what.p[0], (size_t)(last - p) + 1))) {
        if (memcmp(p, what.p, what.n) == 0) return p;
        p++;
    }
    return NULL;
}

static bool is_space(char c) {
    return c == ' ' || (c >= '\t' && c <= '\r');
}

static view trimmed(view v) {
    while (v.n && is_space(v.p[0])) v.p++, v.n--;
    while (v.n && is_space(v.p[v.n - 1])) v.n--;
    return v;
}

int64_t qore_text_contains(STR(self), STR(what), AT) {
    (void)at;
    return find_bytes(VIEW(self), VIEW(what)) != NULL;
}

int64_t qore_text_starts_with(STR(self), STR(what), AT) {
    (void)at;
    view s = VIEW(self), w = VIEW(what);
    return s.n >= w.n && memcmp(s.p, w.p, w.n) == 0;
}

int64_t qore_text_ends_with(STR(self), STR(what), AT) {
    (void)at;
    view s = VIEW(self), w = VIEW(what);
    return s.n >= w.n && memcmp(s.p + (s.n - w.n), w.p, w.n) == 0;
}

int64_t qore_text_find(STR(self), STR(what), AT) {
    (void)at;
    view s = VIEW(self);
    const char *p = find_bytes(s, VIEW(what));
    return p ? p - s.p : -1;
}

int64_t qore_text_byte(STR(self), int64_t index, AT) {
    view s = VIEW(self);
    if ((uint64_t)index >= s.n) fail_with("text index out of bounds", at);
    return (unsigned char)s.p[index];
}

qore_heap *qore_text_slice(STR(self), int64_t start, int64_t end, AT) {
    view s = VIEW(self);
    if (start < 0 || end < start || (uint64_t)end > s.n) fail_with("text slice out of bounds", at);
    return new_text((view){s.p + start, (size_t)(end - start)}, at);
}

qore_heap *qore_text_trim(STR(self), AT) {
    return new_text(trimmed(VIEW(self)), at);
}

static char lower_char(char c) {
    return c >= 'A' && c <= 'Z' ? (char)(c + 32) : c;
}

static bool same_word(view a, view b) {
    if (a.n != b.n) return false;
    for (size_t i = 0; i < a.n; i++) {
        if (lower_char(a.p[i]) != lower_char(b.p[i])) return false;
    }
    return true;
}

qore_heap *qore_text_lower(STR(self), AT) {
    qore_heap *h = new_text(VIEW(self), at);
    for (size_t i = 0; i < h->len; i++) h->data[i] = (unsigned char)lower_char((char)h->data[i]);
    return h;
}

qore_heap *qore_text_upper(STR(self), AT) {
    qore_heap *h = new_text(VIEW(self), at);
    for (size_t i = 0; i < h->len; i++) {
        if (h->data[i] >= 'a' && h->data[i] <= 'z') h->data[i] -= 32;
    }
    return h;
}

qore_heap *qore_text_replace(STR(self), STR(what), STR(with), AT) {
    view s = VIEW(self), w = VIEW(what), by = VIEW(with);
    if (!w.n) return new_text(s, at);
    qore_heap *h = heap_create(1, at);
    const char *p;
    while ((p = find_bytes(s, w))) {
        size_t before = (size_t)(p - s.p);
        append_view(h, (view){s.p, before}, at);
        append_view(h, by, at);
        s.p = p + w.n;
        s.n -= before + w.n;
    }
    append_view(h, s, at);
    return h;
}

int64_t qore_text_parts(STR(self), STR(separator), AT) {
    view s = VIEW(self), w = VIEW(separator);
    if (!w.n) fail_with("the separator is empty", at);
    int64_t count = 1;
    const char *p;
    while ((p = find_bytes(s, w))) {
        s.n -= (size_t)(p - s.p) + w.n;
        s.p = p + w.n;
        count++;
    }
    return count;
}

qore_heap *qore_text_part(STR(self), STR(separator), int64_t index, AT) {
    view s = VIEW(self), w = VIEW(separator);
    if (!w.n) fail_with("the separator is empty", at);
    if (index < 0) return heap_create(1, at);
    for (;;) {
        const char *p = find_bytes(s, w);
        size_t n = p ? (size_t)(p - s.p) : s.n;
        if (index-- == 0) return new_text((view){s.p, n}, at);
        if (!p) return heap_create(1, at);
        s.p += n + w.n;
        s.n -= n + w.n;
    }
}

static bool parse_int(view v, int64_t *out) {
    bool negative = v.n && v.p[0] == '-';
    size_t i = v.n && (v.p[0] == '-' || v.p[0] == '+');
    if (i == v.n) return false;
    uint64_t n = 0, most = (uint64_t)INT64_MAX + negative;
    for (; i < v.n; i++) {
        unsigned digit = (unsigned char)v.p[i] - (unsigned)'0';
        if (digit > 9 || n > (most - digit) / 10) return false;
        n = n * 10 + digit;
    }
    *out = negative ? (int64_t)(0 - n) : (int64_t)n;
    return true;
}

static bool parse_float(view v, double *out) {
    char text[400];
    if (!v.n || v.n >= sizeof text) return false;
    for (size_t i = 0; i < v.n; i++) {
        if (!strchr("0123456789+-.eE", v.p[i]) || !v.p[i]) return false;
    }
    memcpy(text, v.p, v.n);
    text[v.n] = 0;
    char *end;
    double value = strtod(text, &end);
    if (end != text + v.n || value - value != 0) return false;
    *out = value;
    return true;
}

int64_t qore_text_to_int(STR(self), int64_t otherwise, AT) {
    (void)at;
    int64_t n;
    return parse_int(trimmed(VIEW(self)), &n) ? n : otherwise;
}

double qore_text_to_float(STR(self), double otherwise, AT) {
    (void)at;
    double x;
    return parse_float(trimmed(VIEW(self)), &x) ? x : otherwise;
}

int64_t qore_text_is_int(STR(self), AT) {
    (void)at;
    int64_t n;
    return parse_int(trimmed(VIEW(self)), &n);
}

qore_heap *qore_text_html(STR(self), AT) {
    view s = VIEW(self);
    qore_heap *h = heap_create(1, at);
    size_t done = 0;
    for (size_t i = 0; i < s.n; i++) {
        view by;
        switch (s.p[i]) {
        case '&': by = LIT("&amp;"); break;
        case '<': by = LIT("&lt;"); break;
        case '>': by = LIT("&gt;"); break;
        case '"': by = LIT("&quot;"); break;
        case '\'': by = LIT("&#39;"); break;
        default: continue;
        }
        append_view(h, (view){s.p + done, i - done}, at);
        append_view(h, by, at);
        done = i + 1;
    }
    append_view(h, (view){s.p + done, s.n - done}, at);
    return h;
}

qore_heap *qore_text_url_encode(STR(self), AT) {
    static const char hex[] = "0123456789ABCDEF";
    view s = VIEW(self);
    qore_heap *h = heap_create(1, at);
    for (size_t i = 0; i < s.n; i++) {
        unsigned char c = (unsigned char)s.p[i];
        bool plain = (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c && strchr("-_.~", c));
        char code[3] = {'%', hex[c >> 4], hex[c & 15]};
        append_view(h, plain ? (view){s.p + i, 1} : (view){code, 3}, at);
    }
    return h;
}

static int hex_digit(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    c = lower_char(c);
    return c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1;
}

/* Undo `%41` and, in forms and queries, `+`. */
static void url_decode(buf *out, view s, bool plus) {
    for (size_t i = 0; i < s.n; i++) {
        char c = s.p[i];
        if (c == '%' && i + 2 < s.n && hex_digit(s.p[i + 1]) >= 0 && hex_digit(s.p[i + 2]) >= 0) {
            c = (char)(hex_digit(s.p[i + 1]) * 16 + hex_digit(s.p[i + 2]));
            i += 2;
        } else if (c == '+' && plus) {
            c = ' ';
        }
        put(out, &c, 1);
    }
}

qore_heap *qore_text_url_decode(STR(self), AT) {
    buf out = {0};
    url_decode(&out, VIEW(self), true);
    qore_heap *h = new_text((view){out.p, out.n}, at);
    free(out.p);
    return h;
}

/* ----- JSON ----- */

void qore__json_text(STR(value), qore_heap *out, AT) {
    static const char hex[] = "0123456789abcdef";
    view s = VIEW(value);
    size_t done = 0;
    append_chars(out, "\"", 1, at);
    for (size_t i = 0; i < s.n; i++) {
        unsigned char c = (unsigned char)s.p[i];
        if (c >= 0x20 && c != '"' && c != '\\') continue;
        char code[6] = {'\\', (char)c, '0', '0', hex[c >> 4], hex[c & 15]};
        size_t n = 2;
        switch (c) {
        case '"': case '\\': break;
        case '\n': code[1] = 'n'; break;
        case '\r': code[1] = 'r'; break;
        case '\t': code[1] = 't'; break;
        default: code[1] = 'u'; n = 6;
        }
        append_view(out, (view){s.p + done, i - done}, at);
        append_view(out, (view){code, n}, at);
        done = i + 1;
    }
    append_view(out, (view){s.p + done, s.n - done}, at);
    append_chars(out, "\"", 1, at);
}

/* JSON has no infinity and no NaN. */
void qore__json_float(double value, qore_heap *out, AT) {
    if (value - value != 0) {
        append_chars(out, "null", 4, at);
    } else {
        qore_text_append_float(out, value, at);
    }
}

qore_heap *qore_json_raw(STR(value), AT) {
    return new_text(VIEW(value), at);
}

/* One value of a document that was read before. The values inside a list or an
 * object follow it; `next` is the first node after them. */
typedef struct {
    uint32_t start, size, key, key_size, next;
    int32_t count;
} json_node;

typedef struct {
    const char *p, *end;
    /* Where to note every value, or null. */
    buf *nodes;
    const char *document;
} cursor;

static void json_space(cursor *c) {
    while (c->p < c->end && (*c->p == ' ' || *c->p == '\n' || *c->p == '\r' || *c->p == '\t')) c->p++;
}

static bool json_take(cursor *c, char wanted) {
    json_space(c);
    if (c->p == c->end || *c->p != wanted) return false;
    c->p++;
    return true;
}

/* Skip a string and report what is between its quotes. */
static bool json_string(cursor *c, view *inside) {
    if (!json_take(c, '"')) return false;
    const char *start = c->p;
    while (c->p < c->end) {
        unsigned char ch = (unsigned char)*c->p++;
        if (ch == '"') {
            *inside = (view){start, (size_t)(c->p - 1 - start)};
            return true;
        }
        if (ch < 0x20) return false;
        if (ch == '\\') {
            if (c->p == c->end) return false;
            char e = *c->p++;
            if (e == 'u') {
                for (int i = 0; i < 4; i++) {
                    if (c->p == c->end || hex_digit(*c->p++) < 0) return false;
                }
            } else if (!e || !strchr("\"\\/bfnrt", e)) {
                return false;
            }
        }
    }
    return false;
}

static bool json_digits(cursor *c) {
    const char *start = c->p;
    while (c->p < c->end && *c->p >= '0' && *c->p <= '9') c->p++;
    return c->p > start;
}

static bool json_number(cursor *c) {
    if (c->p < c->end && *c->p == '-') c->p++;
    const char *first = c->p;
    if (!json_digits(c) || (*first == '0' && c->p - first > 1)) return false;
    if (c->p < c->end && *c->p == '.') {
        c->p++;
        if (!json_digits(c)) return false;
    }
    if (c->p < c->end && (*c->p == 'e' || *c->p == 'E')) {
        c->p++;
        if (c->p < c->end && (*c->p == '+' || *c->p == '-')) c->p++;
        if (!json_digits(c)) return false;
    }
    return true;
}

/* Copy a string, undoing its escapes. */
static void json_unescape(buf *out, view s) {
    for (size_t i = 0; i < s.n; i++) {
        char c = s.p[i];
        if (c != '\\') {
            put(out, &c, 1);
            continue;
        }
        c = s.p[++i];
        switch (c) {
        case 'b': c = '\b'; break;
        case 'f': c = '\f'; break;
        case 'n': c = '\n'; break;
        case 'r': c = '\r'; break;
        case 't': c = '\t'; break;
        case 'u': {
            uint32_t code = 0;
            for (int k = 1; k <= 4; k++) code = code * 16 + (uint32_t)hex_digit(s.p[i + (size_t)k]);
            i += 4;
            if (code >= 0xD800 && code < 0xDC00 && i + 6 < s.n && s.p[i + 1] == '\\' && s.p[i + 2] == 'u') {
                uint32_t low = 0;
                for (int k = 3; k <= 6; k++) low = low * 16 + (uint32_t)hex_digit(s.p[i + (size_t)k]);
                if (low >= 0xDC00 && low < 0xE000) {
                    code = 0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00);
                    i += 6;
                }
            }
            if (code >= 0xD800 && code < 0xE000) code = 0xFFFD;
            char utf8[4];
            size_t n;
            if (code < 0x80) {
                utf8[0] = (char)code, n = 1;
            } else if (code < 0x800) {
                utf8[0] = (char)(0xC0 | code >> 6), utf8[1] = (char)(0x80 | (code & 63)), n = 2;
            } else if (code < 0x10000) {
                utf8[0] = (char)(0xE0 | code >> 12), utf8[1] = (char)(0x80 | (code >> 6 & 63));
                utf8[2] = (char)(0x80 | (code & 63)), n = 3;
            } else {
                utf8[0] = (char)(0xF0 | code >> 18), utf8[1] = (char)(0x80 | (code >> 12 & 63));
                utf8[2] = (char)(0x80 | (code >> 6 & 63)), utf8[3] = (char)(0x80 | (code & 63)), n = 4;
            }
            put(out, utf8, n);
            continue;
        }
        default: break;
        }
        put(out, &c, 1);
    }
}

static bool json_key_is(view key, view wanted) {
    /* An escape is longer than what it stands for. */
    if (key.n < wanted.n) return false;
    if (key.n == wanted.n) return same(key, wanted) && !memchr(key.p, '\\', key.n);
    if (!memchr(key.p, '\\', key.n)) return false;
    buf plain = {0};
    json_unescape(&plain, key);
    bool result = same((view){plain.p ? plain.p : "", plain.n}, wanted);
    free(plain.p);
    return result;
}

#define JSON_DEPTH 200

/* Skip one value, checking it. With a path, also find what it names: a field
 * or an index for each part. As in JavaScript, the last of equal keys wins. */
static bool json_value(cursor *c, int depth, view name, const view *path, view *found, int64_t *count) {
    json_space(c);
    if (c->p == c->end || depth > JSON_DEPTH) return false;
    const char *start = c->p;
    size_t place = 0;
    if (c->nodes) {
        json_node node = {.start = (uint32_t)(start - c->document), .key_size = (uint32_t)name.n};
        if (name.p) node.key = (uint32_t)(name.p - c->document);
        place = c->nodes->n;
        put(c->nodes, (const char *)&node, sizeof node);
    }
    int64_t n = 0;
    view next = {0}, wanted = {0};
    bool deeper = path && path->n;
    if (deeper) {
        const char *dot = memchr(path->p, '.', path->n);
        wanted = (view){path->p, dot ? (size_t)(dot - path->p) : path->n};
        next = dot ? (view){dot + 1, path->n - wanted.n - 1} : (view){path->p + path->n, 0};
    }
    char open = *c->p;
    if (open == '{' || open == '[') {
        char close = open == '{' ? '}' : ']';
        int64_t index = -1;
        if (deeper && open == '[' && !parse_int(wanted, &index)) index = -1;
        c->p++;
        if (!json_take(c, close)) {
            do {
                bool match = deeper && open == '[' && n == index;
                view key = {0};
                if (open == '{') {
                    if (!json_string(c, &key) || !json_take(c, ':')) return false;
                    match = deeper && json_key_is(key, wanted);
                }
                if (match) *found = (view){0};
                if (!json_value(c, depth + 1, key, match ? &next : NULL, found, count)) return false;
                n++;
            } while (json_take(c, ','));
            if (!json_take(c, close)) return false;
        }
    } else if (open == '"') {
        view inside;
        if (!json_string(c, &inside)) return false;
        n = -1;
    } else if (open == '-' || (open >= '0' && open <= '9')) {
        if (!json_number(c)) return false;
        n = -1;
    } else {
        view left = {c->p, (size_t)(c->end - c->p)}, word = LIT("null");
        if (open == 't') word = LIT("true");
        if (open == 'f') word = LIT("false");
        if (left.n < word.n || memcmp(left.p, word.p, word.n)) return false;
        c->p += word.n;
        n = -1;
    }
    if (c->nodes) {
        json_node *node = (json_node *)(void *)(c->nodes->p + place);
        node->size = (uint32_t)(c->p - start);
        node->count = (int32_t)n;
        node->next = (uint32_t)(c->nodes->n / sizeof *node);
    }
    if (path && !path->n) {
        *found = (view){start, (size_t)(c->p - start)};
        *count = n;
    }
    return true;
}

/* Documents up to this size are kept with their nodes, so that the next look at
 * the same document does not read it again. */
#define JSON_KEEP (1 << 20)

QORE_LOCAL struct {
    buf document, nodes;
    bool filled, sound;
    /* The element of a list that was last asked for: the next one is near. */
    uint32_t list, element;
    int64_t index;
} seen;

static void json_note(view document) {
    seen.filled = false;
    seen.document.n = seen.nodes.n = 0;
    put(&seen.document, document.p, document.n);
    cursor c = {seen.document.p, seen.document.p + document.n, &seen.nodes, seen.document.p};
    seen.sound = json_value(&c, 0, (view){0}, NULL, NULL, NULL);
    json_space(&c);
    if (c.p != c.end) seen.sound = false;
    seen.index = -1;
    seen.filled = true;
}

/* The node that `path` names, or null. */
static const json_node *json_find(view path) {
    const json_node *nodes = (const json_node *)(const void *)seen.nodes.p;
    uint32_t at = 0;
    while (path.n) {
        const char *dot = memchr(path.p, '.', path.n);
        view wanted = {path.p, dot ? (size_t)(dot - path.p) : path.n};
        path = dot ? (view){dot + 1, path.n - wanted.n - 1} : (view){0};
        const json_node *in = &nodes[at];
        uint32_t child = at + 1, match = 0;
        if (seen.document.p[in->start] == '[') {
            int64_t index, from = 0;
            if (!parse_int(wanted, &index) || index < 0 || index >= in->count) return NULL;
            if (seen.index >= 0 && seen.list == at && seen.index <= index) child = seen.element, from = seen.index;
            for (; from < index; from++) child = nodes[child].next;
            seen.list = at, seen.element = match = child, seen.index = index;
        } else if (seen.document.p[in->start] == '{') {
            for (; child < in->next; child = nodes[child].next) {
                if (json_key_is((view){seen.document.p + nodes[child].key, nodes[child].key_size}, wanted)) match = child;
            }
        }
        if (!match) return NULL;
        at = match;
    }
    return &nodes[at];
}

/* The value that `path` names, or nothing if there is none or the document is
 * broken anywhere. */
static view json_at(view document, view path, int64_t *count) {
    if (!document.n) return (view){0};
    if (document.n <= JSON_KEEP) {
        if (!seen.filled || !same(document, (view){seen.document.p, seen.document.n})) json_note(document);
        const json_node *node = seen.sound ? json_find(path) : NULL;
        if (!node) return (view){0};
        if (count) *count = node->count;
        return (view){document.p + node->start, node->size};
    }
    cursor c = {document.p, document.p + document.n, NULL, NULL};
    view found = {0};
    int64_t n = -1;
    if (!json_value(&c, 0, (view){0}, &path, &found, &n)) return (view){0};
    json_space(&c);
    if (c.p != c.end) return (view){0};
    if (count) *count = n;
    return found;
}

int64_t qore_text_is_json(STR(self), AT) {
    (void)at;
    return json_at(VIEW(self), LIT(""), NULL).p != NULL;
}

int64_t qore_text_json_has(STR(self), STR(path), AT) {
    (void)at;
    return json_at(VIEW(self), VIEW(path), NULL).p != NULL;
}

int64_t qore_text_json_len(STR(self), STR(path), AT) {
    (void)at;
    int64_t count = -1;
    return json_at(VIEW(self), VIEW(path), &count).p ? count : -1;
}

qore_heap *qore_text_json_get(STR(self), STR(path), AT) {
    view v = json_at(VIEW(self), VIEW(path), NULL);
    if (!v.p || v.p[0] != '"') return new_text(v, at);
    buf plain = {0};
    json_unescape(&plain, (view){v.p + 1, v.n - 2});
    qore_heap *h = new_text((view){plain.p, plain.n}, at);
    free(plain.p);
    return h;
}

int64_t qore_text_json_int(STR(self), STR(path), int64_t otherwise, AT) {
    (void)at;
    int64_t n;
    return parse_int(json_at(VIEW(self), VIEW(path), NULL), &n) ? n : otherwise;
}

double qore_text_json_float(STR(self), STR(path), double otherwise, AT) {
    (void)at;
    double x;
    return parse_float(json_at(VIEW(self), VIEW(path), NULL), &x) ? x : otherwise;
}

int64_t qore_text_json_bool(STR(self), STR(path), int64_t otherwise, AT) {
    (void)at;
    view v = json_at(VIEW(self), VIEW(path), NULL);
    return v.p && v.p[0] == 't' ? 1 : v.p && v.p[0] == 'f' ? 0 : otherwise;
}

/* ----- files and environment ----- */

/* Read a whole file. False if there is none. */
static bool read_file(const char *path, buf *out) {
    file_info info;
    if (!find_file(path, &info) || (info.st_mode & S_IFMT) != S_IFREG) return false;
    FILE *f = open_file(path, "rb");
    if (!f) return false;
    size_t got;
    do {
        got = fread(room(out, 65536), 1, 65536, f);
        out->n += got;
    } while (got);
    bool fine = !ferror(f);
    fclose(f);
    return fine;
}

/* Paths with a zero inside would name another file. */
static char *path_string(view path, AT) {
    if (!path.n || memchr(path.p, 0, path.n)) fail_with("invalid file path", at);
    return c_string(path);
}

qore_heap *qore_file_read(STR(path), AT) {
    view name = VIEW(path);
    char *p = path_string(name, at);
    buf content = {0};
    errno = 0;
    if (!read_file(p, &content)) fail_about("cannot read file", name, errno ? strerror(errno) : "not a file", at);
    free(p);
    qore_heap *h = new_text((view){content.p, content.n}, at);
    free(content.p);
    return h;
}

int64_t qore_file_exists(STR(path), AT) {
    char *p = path_string(VIEW(path), at);
    file_info info;
    bool found = find_file(p, &info);
    free(p);
    return found;
}

static int64_t write_file(view path, view content, const char *mode, AT) {
    char *p = path_string(path, at);
    FILE *f = open_file(p, mode);
    free(p);
    if (!f) return 0;
    bool fine = fwrite(content.p, 1, content.n, f) == content.n;
    return fclose(f) == 0 && fine;
}

int64_t qore_file_write(STR(path), STR(content), AT) {
    return write_file(VIEW(path), VIEW(content), "wb", at);
}

int64_t qore_file_append(STR(path), STR(content), AT) {
    return write_file(VIEW(path), VIEW(content), "ab", at);
}

qore_heap *qore_env_get(STR(name), STR(otherwise), AT) {
    char *n = c_string(VIEW(name));
#ifdef _WIN32
    wchar_t *w = wide(n);
    const wchar_t *value = _wgetenv(w);
    free(w);
    free(n);
    buf plain = {0};
    if (value) put_wide(&plain, value);
    qore_heap *h = new_text(value ? (view){plain.p, plain.n} : VIEW(otherwise), at);
    free(plain.p);
    return h;
#else
    const char *value = getenv(n);
    free(n);
    return new_text(value ? (view){value, strlen(value)} : VIEW(otherwise), at);
#endif
}

/* ----- time and random numbers ----- */

static int64_t clock_ms(void) {
#ifdef _WIN32
    FILETIME t; /* in steps of 100 ns since 1601 */
    GetSystemTimeAsFileTime(&t);
    return (int64_t)(((uint64_t)t.dwHighDateTime << 32 | t.dwLowDateTime) / 10000) - 11644473600000;
#else
    struct timespec t;
    timespec_get(&t, TIME_UTC);
    return (int64_t)t.tv_sec * 1000 + t.tv_nsec / 1000000;
#endif
}

int64_t qore_time_now(AT) {
    (void)at;
    return clock_ms();
}

static struct tm utc(int64_t ms) {
    time_t seconds = (time_t)(ms / 1000);
    struct tm parts = {0};
#ifdef _WIN32
    gmtime_s(&parts, &seconds);
#else
    gmtime_r(&seconds, &parts);
#endif
    return parts;
}

qore_heap *qore_time_format(int64_t ms, AT) {
    if (ms < 0 || ms > 253402300799999) fail_with("time out of range", at);
    struct tm t = utc(ms);
    char text[80];
    int n = snprintf(text, sizeof text, "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", t.tm_year + 1900, t.tm_mon + 1, t.tm_mday,
                     t.tm_hour, t.tm_min, t.tm_sec, (int)(ms % 1000));
    return new_text((view){text, (size_t)n}, at);
}

#ifdef _WIN32
extern int rand_s(unsigned int *);
#elif defined(__linux__)
#include <sys/random.h>
#endif

/* Random bytes that nobody can predict. */
static void random_bytes(unsigned char *out, size_t n) {
#ifdef _WIN32
    for (size_t i = 0; i < n; i++) {
        unsigned int word;
        if (rand_s(&word)) out_of_memory();
        out[i] = (unsigned char)word;
    }
#elif defined(__linux__)
    while (n) {
        ssize_t got = getrandom(out, n, 0);
        if (got < 0 && errno != EINTR) {
            fputs("qore panic: the system has no random numbers\n", stderr);
            exit(101);
        }
        if (got > 0) out += got, n -= (size_t)got;
    }
#else
    arc4random_buf(out, n);
#endif
}

int64_t qore_random_int(int64_t low, int64_t high, AT) {
    if (low >= high) fail_with("random::int needs low < high", at);
    uint64_t span = (uint64_t)high - (uint64_t)low, n;
    /* Drop the values that would make some results more likely. */
    uint64_t reject = (0 - span) % span;
    do random_bytes((unsigned char *)&n, sizeof n);
    while (n < reject);
    return (int64_t)((uint64_t)low + n % span);
}

qore_heap *qore_random_token(AT) {
    static const char hex[] = "0123456789abcdef";
    unsigned char bytes[16];
    char text[32];
    random_bytes(bytes, sizeof bytes);
    for (int i = 0; i < 16; i++) text[2 * i] = hex[bytes[i] >> 4], text[2 * i + 1] = hex[bytes[i] & 15];
    return new_text((view){text, 32}, at);
}

/* ----- key-value store -----
 *
 * Entries are in the order they were first set. Removed ones leave a hole
 * until the next time they are counted off by `db::key`. With a file, every
 * change is added to its end, so a program that stops half way loses at most
 * the change it was writing. */

typedef struct {
    char *key, *value; /* key is NULL in a hole */
    size_t key_len, value_len, hash;
} db_entry;

static struct {
    db_entry *entries;
    uint32_t *index; /* entry + 1, or 0 */
    size_t count, used, capacity, slots;
    FILE *file;
    bool unsaved, shared;
} db;

static size_t hash_bytes(view v) {
    uint64_t h = 0x9E3779B97F4A7C15u ^ v.n;
    while (v.n >= 8) {
        uint64_t word;
        memcpy(&word, v.p, 8);
        h = (h ^ word) * 0xff51afd7ed558ccdu;
        h ^= h >> 32;
        v.p += 8, v.n -= 8;
    }
    while (v.n--) h = (h ^ (unsigned char)*v.p++) * 0x100000001b3u;
    h ^= h >> 29;
    return (size_t)(h * 0xbf58476d1ce4e5b9u >> 16);
}

/* The slot of `key`, or the empty slot where it belongs. */
static size_t db_slot(view key, size_t hash) {
    size_t slot = hash & (db.slots - 1);
    while (db.index[slot]) {
        const db_entry *e = &db.entries[db.index[slot] - 1];
        if (e->key && e->hash == hash && same((view){e->key, e->key_len}, key)) break;
        slot = (slot + 1) & (db.slots - 1);
    }
    return slot;
}

/* Close the holes and make the index fit. */
static void db_rebuild(void) {
    size_t kept = 0;
    for (size_t i = 0; i < db.used; i++) {
        if (db.entries[i].key) db.entries[kept++] = db.entries[i];
    }
    db.used = kept;
    size_t slots = 64;
    while (slots < (kept + 1) * 4) slots *= 2;
    free(db.index);
    db.index = must(calloc(slots, sizeof *db.index));
    db.slots = slots;
    for (size_t i = 0; i < kept; i++) {
        db.index[db_slot((view){db.entries[i].key, db.entries[i].key_len}, db.entries[i].hash)] = (uint32_t)i + 1;
    }
}

static db_entry *db_find(view key) {
    if (!db.count) return NULL;
    uint32_t at = db.index[db_slot(key, hash_bytes(key))];
    return at ? &db.entries[at - 1] : NULL;
}

static void db_put(view key, view value) {
    char *copy = must(malloc(value.n + 1));
    memcpy(copy, value.p, value.n);
    db_entry *e = db_find(key);
    if (e) {
        free(e->value);
    } else {
        if ((db.used + 1) * 2 > db.slots) db_rebuild();
        if (db.used >= UINT32_MAX - 1) out_of_memory();
        if (db.used == db.capacity) {
            db.capacity = db.capacity ? db.capacity * 2 : 64;
            db.entries = must(realloc(db.entries, db.capacity * sizeof *db.entries));
        }
        size_t hash = hash_bytes(key), slot = db_slot(key, hash);
        e = &db.entries[db.used++];
        *e = (db_entry){.key = c_string(key), .key_len = key.n, .hash = hash};
        db.index[slot] = (uint32_t)db.used;
        db.count++;
    }
    e->value = copy;
    e->value_len = value.n;
}

static bool db_drop(view key) {
    db_entry *e = db_find(key);
    if (!e) return false;
    free(e->key);
    free(e->value);
    e->key = e->value = NULL; /* its slot keeps the search going past it */
    db.count--;
    return true;
}

static void db_line(FILE *f, char kind, view key, view value) {
    fprintf(f, "%c %zu %zu\n", kind, key.n, value.n);
    fwrite(key.p, 1, key.n, f);
    fwrite(value.p, 1, value.n, f);
    fputc('\n', f);
}

static void db_log(char kind, view key, view value) {
    if (!db.file) return;
    db_line(db.file, kind, key, value);
    db.unsaved = true;
}

/* Hand changes to the system before anyone is told about them. */
static void db_save(void) {
    if (!db.unsaved) return;
    db.unsaved = false;
    if (fflush(db.file) != 0) {
        fputs("qore panic: cannot save the db file\n", stderr);
        _exit(101);
    }
}

static void db_check(AT) {
    if (db.shared) fail_with("db:: cannot be used with several web::workers, which do not share memory", at);
}

/* Read `<digits><stop>`. */
static bool db_number(view *s, char stop, size_t *out) {
    size_t n = 0, i = 0;
    while (i < s->n && i < 12 && s->p[i] >= '0' && s->p[i] <= '9') n = n * 10 + (size_t)(s->p[i++] - '0');
    if (!i || i >= s->n || s->p[i] != stop) return false;
    s->p += i + 1, s->n -= i + 1;
    *out = n;
    return true;
}

void qore_db_open(STR(path), AT) {
    FIRST_THREAD(at);
    db_check(at);
    view name = VIEW(path);
    if (db.file || db.count) fail_with("db::open must come first, and only once", at);
    char *p = path_string(name, at);
    buf old = {0};
    file_info info;
    bool known = find_file(p, &info);
    (void)known;
    if (known && !read_file(p, &old)) fail_about("cannot read", name, NULL, at);
    view header = LIT("qore-db 1\n"), s = {old.p ? old.p : "", old.n};
    if (s.n >= header.n && memcmp(s.p, header.p, header.n) == 0) {
        s.p += header.n, s.n -= header.n;
    } else if (s.n) {
        fail_about("not a db file:", name, NULL, at);
    }
    size_t changes = 0;
    while (s.n > 2 && s.p[1] == ' ') {
        view line = {s.p + 2, s.n - 2};
        size_t key, value;
        if (!db_number(&line, ' ', &key) || !db_number(&line, '\n', &value) || line.n < key + value + 1) break;
        if (line.p[key + value] != '\n') break;
        view k = {line.p, key};
        if (s.p[0] == '=') {
            db_put(k, (view){line.p + key, value});
        } else if (s.p[0] == '-') {
            db_drop(k);
        } else {
            break;
        }
        changes++;
        s.p = line.p + key + value + 1, s.n = line.n - key - value - 1;
    }
    /* Start again from what is left if much of the file is out of date, or if
       its end is damaged. */
    if (!old.n || s.n || changes > db.count * 2 + 100) {
        char *next = must(malloc(strlen(p) + 5));
        strcat(strcpy(next, p), ".new");
        FILE *f = open_file(next, "wb");
        if (!f) fail_about("cannot write", name, strerror(errno), at);
#ifndef _WIN32
        /* A new store may hold secrets: only its owner can read it. */
        fchmod(fileno(f), known ? info.st_mode & 0777 : 0600);
#endif
        fwrite(header.p, 1, header.n, f);
        for (size_t i = 0; i < db.used; i++) {
            db_entry *e = &db.entries[i];
            if (e->key) db_line(f, '=', (view){e->key, e->key_len}, (view){e->value, e->value_len});
        }
        bool fine = !ferror(f);
        fine = fclose(f) == 0 && fine;
        if (!fine || !move_file(next, p)) fail_about("cannot write", name, strerror(errno), at);
        free(next);
    }
    db.file = open_file(p, "ab");
    if (!db.file) fail_about("cannot write", name, strerror(errno), at);
    free(old.p);
    free(p);
}

void qore_db_set(STR(key), STR(value), AT) {
    FIRST_THREAD(at);
    db_check(at);
    db_put(VIEW(key), VIEW(value));
    db_log('=', VIEW(key), VIEW(value));
}

qore_heap *qore_db_get(STR(key), AT) {
    FIRST_THREAD(at);
    db_check(at);
    const db_entry *e = db_find(VIEW(key));
    return new_text(e ? (view){e->value, e->value_len} : LIT(""), at);
}

int64_t qore_db_has(STR(key), AT) {
    FIRST_THREAD(at);
    db_check(at);
    return db_find(VIEW(key)) != NULL;
}

int64_t qore_db_remove(STR(key), AT) {
    FIRST_THREAD(at);
    db_check(at);
    if (!db_drop(VIEW(key))) return 0;
    db_log('-', VIEW(key), LIT(""));
    return 1;
}

int64_t qore_db_len(AT) {
    FIRST_THREAD(at);
    db_check(at);
    return (int64_t)db.count;
}

qore_heap *qore_db_key(int64_t index, AT) {
    FIRST_THREAD(at);
    db_check(at);
    if ((uint64_t)index >= db.count) fail_with("db::key index out of bounds", at);
    if (db.used != db.count) db_rebuild();
    const db_entry *e = &db.entries[index];
    return new_text((view){e->key, e->key_len}, at);
}
/* Web server for `web::` functions: HTTP/1.1 and WebSocket on one thread.
 *
 * The program asks for the next event and answers it. Between two events
 * this file reads from every connection that has something to say, using
 * epoll on Linux and poll elsewhere. Only complete requests and messages
 * reach the program, and answers are written without ever waiting for a slow
 * client. */
#ifdef _WIN32
typedef SOCKET socket_t;
#define NO_SOCKET INVALID_SOCKET
#define poll WSAPoll
#define MSG_NOSIGNAL 0
#define SHUT_WR SD_SEND
#define again() (WSAGetLastError() == WSAEWOULDBLOCK)
#define close_socket closesocket
#else
#include <arpa/inet.h>
#include <netdb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <signal.h>
#include <sys/socket.h>
#include <sys/wait.h>
typedef int socket_t;
#define NO_SOCKET (-1)
#define again() (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR)
#define close_socket close
#ifdef __linux__
#include <sys/epoll.h>
#include <sys/prctl.h>
#else
#include <poll.h>
#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0
#endif
#endif
#endif

#define READ_SIZE 16384
#define MAX_HEAD (64 * 1024)
#define MAX_BODY ((size_t)16 * 1024 * 1024)
#define MAX_HEADERS 100
#define MAX_PARAMS 16
/* Stop taking requests from a client that does not read its answers. */
#define OUT_PAUSE (1024 * 1024)
#define OUT_LIMIT ((size_t)32 * 1024 * 1024)
#define HEAD_TIMEOUT 30000
#define IDLE_TIMEOUT 75000
#define PING_AFTER 30000
#define SOCKET_TIMEOUT 90000
#define DRAIN_TIME 2000

typedef struct conn {
    socket_t fd;
    uint32_t slot, generation;
    enum { HTTP, SOCKET_OPEN, DRAINING } kind;
    buf in, out;
    size_t in_start, scanned, out_start;
    int64_t last, since, sent; /* times of input, of a request's start, of output */
    bool queued, dirty, blocked, ended, close_after, gone, tell_closed;
    unsigned interest;
    struct conn *next_ready, *next_dirty;
    char ip[46];
    /* WebSocket */
    char *target;
    size_t target_len;
    buf message;
    int fragments; /* opcode of the message being collected, or 0 */
    struct conn *next_socket, *previous_socket;
} conn;

typedef struct {
    view name, value;
} header;

enum event { NOTHING, REQUEST, OPENING, MESSAGE, CLOSED, TICK };

/* The event that the program is handling. Views point into the connection's
 * input, which stays where it is until the next event. */
static struct {
    enum event event;
    conn *c;
    view method, target, path, query, body;
    header headers[MAX_HEADERS];
    size_t header_count;
    view param_names[MAX_PARAMS], params[MAX_PARAMS];
    size_t param_count;
    size_t consumed; /* input bytes behind this event */
    int status;
    buf extra; /* header lines set by the program */
    bool answered, keep, accept, accepted, other_method;
} cur;

static struct {
    bool listening, stopping, starved;
    socket_t fd;
    int64_t port, now, swept, second;
    char date[40];
    conn **conns;
    uint32_t slots, *free_slots, free_count, free_capacity;
    conn *ready, **ready_end, *dirty, *sockets;
    int64_t every, next_tick;
    buf decoded; /* path without %-codes */
    buf origins; /* allowed ones, each after a zero */
#ifdef __linux__
    int epoll;
#endif
} web = {.fd = NO_SOCKET};

static int worker_index;

static int64_t steady_ms(void) {
#ifdef _WIN32
    return (int64_t)GetTickCount64();
#else
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (int64_t)t.tv_sec * 1000 + t.tv_nsec / 1000000;
#endif
}

/* ----- connections ----- */

static size_t pending(const conn *c) {
    return c->out.n - c->out_start;
}

static view input(const conn *c) {
    return (view){c->in.p ? c->in.p + c->in_start : "", c->in.n - c->in_start};
}

static void enqueue(conn *c) {
    if (c->queued) return;
    c->queued = true;
    c->next_ready = NULL;
    *web.ready_end = c;
    web.ready_end = &c->next_ready;
}

/* Tell the system what to wait for: input unless the client owes us reading,
 * and room for output if the last write did not fit. */
static void update_interest(conn *c) {
    unsigned wanted = (c->ended || pending(c) > OUT_PAUSE ? 0 : 1u) | (c->blocked ? 2u : 0);
    if (wanted == c->interest || c->gone) return;
    c->interest = wanted;
#ifdef __linux__
    struct epoll_event e = {.events = (wanted & 1 ? EPOLLIN : 0) | (wanted & 2 ? EPOLLOUT : 0)};
    e.data.u64 = (uint64_t)c->generation << 32 | c->slot;
    epoll_ctl(web.epoll, EPOLL_CTL_MOD, c->fd, &e);
#endif
}

static void release(conn *c) {
    if (c->queued || c == cur.c) return; /* whoever holds it releases it */
    for (conn **d = &web.dirty; c->dirty && *d; d = &(*d)->next_dirty) {
        if (*d == c) {
            *d = c->next_dirty;
            break;
        }
    }
    web.conns[c->slot] = NULL;
    if (web.free_count == web.free_capacity) {
        web.free_capacity = web.free_capacity ? web.free_capacity * 2 : 64;
        web.free_slots = must(realloc(web.free_slots, web.free_capacity * sizeof *web.free_slots));
    }
    web.free_slots[web.free_count++] = c->slot;
    free(c->in.p);
    free(c->out.p);
    free(c->message.p);
    free(c->target);
    free(c);
}

/* Close the network side now. The program hears about WebSockets it accepted
 * before their memory is released. */
static void drop(conn *c) {
    if (c->gone) return;
    c->gone = true;
    close_socket(c->fd); /* also leaves epoll */
    c->fd = NO_SOCKET;
    if (c->kind == SOCKET_OPEN) {
        if (c->next_socket) c->next_socket->previous_socket = c->previous_socket;
        if (c->previous_socket) c->previous_socket->next_socket = c->next_socket;
        else web.sockets = c->next_socket;
        c->tell_closed = true;
        enqueue(c);
    }
    release(c);
}

static void flush(conn *c) {
    if (c->gone) return;
    if (pending(c)) db_save();
    while (pending(c)) {
        size_t n = pending(c);
        if (n > 1 << 30) n = 1 << 30;
        long sent = (long)send(c->fd, c->out.p + c->out_start, (int)n, MSG_NOSIGNAL);
        if (sent < 0) {
            if (!again()) {
                drop(c);
                return;
            }
#ifndef _WIN32
            if (errno == EINTR) continue;
#endif
            c->blocked = true;
            update_interest(c);
            return;
        }
        c->out_start += (size_t)sent;
        c->sent = web.now;
    }
    c->out.n = c->out_start = 0;
    c->blocked = false;
    if (c->out.cap > OUT_PAUSE) {
        free(c->out.p);
        c->out = (buf){0};
    }
    if (c->close_after && c->kind != DRAINING) {
        /* Closing with unread input would destroy the answer on its way. */
        if (c->ended) {
            drop(c);
            return;
        }
        shutdown(c->fd, SHUT_WR);
        if (c->kind == SOCKET_OPEN) {
            drop(c);
            return;
        }
        c->kind = DRAINING;
        c->since = web.now;
    }
    update_interest(c);
}

/* Write soon: before waiting, or now if there is a lot. */
static void flush_later(conn *c) {
    if (pending(c) > OUT_LIMIT) {
        drop(c);
    } else if (pending(c) > 256 * 1024 && !c->blocked) {
        flush(c);
    } else if (!c->dirty) {
        c->dirty = true;
        c->next_dirty = web.dirty;
        web.dirty = c;
    }
}

static void flush_dirty(void) {
    while (web.dirty) {
        conn *c = web.dirty;
        web.dirty = c->next_dirty;
        c->dirty = false;
        if (!c->blocked) flush(c);
    }
}

static void nonblocking(socket_t fd) {
#ifdef _WIN32
    u_long yes = 1;
    ioctlsocket(fd, FIONBIO, &yes);
#else
    fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK);
    fcntl(fd, F_SETFD, FD_CLOEXEC);
#endif
}

static void watch_listener(bool on) {
    web.starved = !on;
#ifdef __linux__
    struct epoll_event e = {.events = on ? EPOLLIN : 0};
    e.data.u64 = UINT64_MAX;
    epoll_ctl(web.epoll, EPOLL_CTL_MOD, web.fd, &e);
#endif
}

static void accept_all(void) {
    static uint32_t generation;
    for (int i = 0; i < 256; i++) {
        struct sockaddr_storage address;
        socklen_t size = sizeof address;
        socket_t fd = accept(web.fd, (struct sockaddr *)&address, &size);
        if (fd == NO_SOCKET) {
#ifdef _WIN32
            if (WSAGetLastError() == WSAEMFILE) watch_listener(false);
#else
            /* Out of file handles: try again in a second. */
            if (errno == EMFILE || errno == ENFILE || errno == ENOBUFS || errno == ENOMEM) watch_listener(false);
#endif
            return;
        }
        nonblocking(fd);
        int yes = 1;
        setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, (const char *)&yes, sizeof yes);
#ifdef SO_NOSIGPIPE
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &yes, sizeof yes);
#endif
        conn *c = must(calloc(1, sizeof *c));
        c->fd = fd;
        c->generation = generation = (generation + 1) & 0x3fffffff;
        c->last = c->since = c->sent = web.now;
        c->interest = 1;
        getnameinfo((struct sockaddr *)&address, size, c->ip, sizeof c->ip, NULL, 0, NI_NUMERICHOST);
        if (web.free_count) {
            c->slot = web.free_slots[--web.free_count];
        } else {
            c->slot = web.slots++;
            if ((c->slot & (c->slot - 1)) == 0) {
                web.conns = must(realloc(web.conns, (c->slot ? (size_t)c->slot * 2 : 1) * sizeof *web.conns));
            }
        }
        web.conns[c->slot] = c;
#ifdef __linux__
        struct epoll_event e = {.events = EPOLLIN};
        e.data.u64 = (uint64_t)c->generation << 32 | c->slot;
        epoll_ctl(web.epoll, EPOLL_CTL_ADD, fd, &e);
#endif
    }
}

static void receive(conn *c) {
    if (c->kind == DRAINING) {
        char ignored[4096];
        long n = (long)recv(c->fd, ignored, sizeof ignored, 0);
        if (n == 0 || (n < 0 && !again())) drop(c);
        return;
    }
    if (c->in_start == c->in.n) {
        c->in.n = c->in_start = c->scanned = 0;
        if (c->in.cap > 1024 * 1024) {
            free(c->in.p);
            c->in = (buf){0};
        }
        c->since = web.now;
    } else if (c->in_start > READ_SIZE && c->in_start * 2 > c->in.n) {
        memmove(c->in.p, c->in.p + c->in_start, c->in.n - c->in_start);
        c->in.n -= c->in_start;
        c->in_start = 0;
    }
    char *into = room(&c->in, READ_SIZE);
    size_t space = c->in.cap - c->in.n;
    long n = (long)recv(c->fd, into, (int)(space > 1 << 20 ? 1 << 20 : space), 0);
    if (n < 0) {
        if (!again()) drop(c);
        return;
    }
    c->last = web.now;
    if (n == 0) {
        c->ended = true;
        update_interest(c);
    }
    c->in.n += (size_t)n;
    enqueue(c);
}

/* Drop clients that take too long, and keep WebSockets alive. */
static void sweep(void) {
    if (web.starved) watch_listener(true);
    for (uint32_t i = 0; i < web.slots; i++) {
        conn *c = web.conns[i];
        if (!c || c->gone || c == cur.c) continue;
        int64_t quiet = web.now - c->last;
        if (c->kind == DRAINING) {
            if (web.now - c->since > DRAIN_TIME) drop(c);
        } else if (pending(c)) {
            if (web.now - c->sent > IDLE_TIMEOUT && c->blocked) drop(c);
        } else if (c->kind == SOCKET_OPEN) {
            if (quiet > SOCKET_TIMEOUT) {
                drop(c);
            } else if (quiet > PING_AFTER) {
                put(&c->out, "\x89\0", 2);
                flush_later(c);
            }
        } else if (c->in.n > c->in_start ? web.now - c->since > HEAD_TIMEOUT + (int64_t)(c->in.n >> 6) : quiet > IDLE_TIMEOUT) {
            drop(c);
        }
    }
}

static void happened(conn *c, bool readable, bool writable) {
    if (writable && c->blocked) {
        c->blocked = false;
        flush(c);
        if (c->gone) return;
        if (!c->blocked) enqueue(c); /* it may have been paused */
    }
    if (readable) receive(c);
}

static void set_now(void) {
    web.now = steady_ms();
}

static void wait_for_events(void) {
    flush_dirty();
    if (web.ready) return;
    db_save();
    fflush(stdout);
    int64_t timeout = 1000;
    if (web.every) {
        int64_t left = web.next_tick - steady_ms();
        if (left < 0) left = 0;
        if (left < timeout) timeout = left;
    }
#ifdef __linux__
    struct epoll_event events[256];
    int n = epoll_wait(web.epoll, events, 256, (int)timeout);
    set_now();
    for (int i = 0; i < n; i++) {
        uint64_t id = events[i].data.u64;
        if (id == UINT64_MAX) {
            accept_all();
            continue;
        }
        conn *c = web.conns[(uint32_t)id];
        if (!c || c->generation != id >> 32 || c->gone) continue;
        unsigned e = events[i].events;
        if ((e & (EPOLLERR | EPOLLHUP)) && !(e & EPOLLIN)) {
            drop(c);
        } else {
            happened(c, (e & EPOLLIN) != 0, (e & EPOLLOUT) != 0);
        }
    }
#else
    static struct pollfd *polls;
    static size_t capacity;
    if (capacity < (size_t)web.slots + 1) {
        capacity = ((size_t)web.slots + 1) * 2;
        polls = must(realloc(polls, capacity * sizeof *polls));
        for (size_t i = 0; i < capacity; i++) polls[i] = (struct pollfd){0};
    }
    uint32_t count = web.slots;
    /* Entries stay in the order of slots; unused ones wait for nothing. */
    unsigned long used = 0;
    static uint32_t *owners;
    static size_t owner_capacity;
    if (owner_capacity < capacity) {
        owner_capacity = capacity;
        owners = must(realloc(owners, owner_capacity * sizeof *owners));
    }
    if (!web.starved) {
        owners[used] = UINT32_MAX;
        polls[used++] = (struct pollfd){.fd = web.fd, .events = POLLIN};
    }
    for (uint32_t i = 0; i < count; i++) {
        conn *c = web.conns[i];
        if (!c || c->gone) continue;
        owners[used] = i;
        polls[used++] = (struct pollfd){.fd = c->fd, .events = (short)((c->interest & 1 ? POLLIN : 0) | (c->interest & 2 ? POLLOUT : 0))};
    }
    int n = 0;
#ifdef _WIN32
    /* WSAPoll refuses an empty list. */
    if (!used) Sleep((DWORD)timeout);
    else
#endif
        n = poll(polls, used, (int)timeout);
    set_now();
    for (unsigned long i = 0; n > 0 && i < used; i++) {
        short e = polls[i].revents;
        if (!e) continue;
        if (owners[i] == UINT32_MAX) {
            accept_all();
            continue;
        }
        conn *c = web.conns[owners[i]];
        if (!c || c->gone) continue;
        if ((e & (POLLERR | POLLHUP | POLLNVAL)) && !(e & POLLIN)) {
            drop(c);
        } else {
            happened(c, (e & POLLIN) != 0, (e & POLLOUT) != 0);
        }
    }
#endif
    if (web.now - web.swept >= 1000) {
        web.swept = web.now;
        sweep();
    }
}

/* ----- answers ----- */

static const char *reason_of(int status) {
    switch (status) {
    case 200: return "OK";
    case 201: return "Created";
    case 202: return "Accepted";
    case 204: return "No Content";
    case 206: return "Partial Content";
    case 301: return "Moved Permanently";
    case 302: return "Found";
    case 303: return "See Other";
    case 304: return "Not Modified";
    case 307: return "Temporary Redirect";
    case 308: return "Permanent Redirect";
    case 400: return "Bad Request";
    case 401: return "Unauthorized";
    case 403: return "Forbidden";
    case 404: return "Not Found";
    case 405: return "Method Not Allowed";
    case 409: return "Conflict";
    case 410: return "Gone";
    case 413: return "Content Too Large";
    case 415: return "Unsupported Media Type";
    case 416: return "Range Not Satisfiable";
    case 422: return "Unprocessable Content";
    case 429: return "Too Many Requests";
    case 431: return "Request Header Fields Too Large";
    case 500: return "Internal Server Error";
    case 501: return "Not Implemented";
    case 503: return "Service Unavailable";
    case 505: return "HTTP Version Not Supported";
    default: return "Status";
    }
}

/* `Date: ...` for this second. */
static view date_line(void) {
    int64_t second = web.now / 1000;
    if (second != web.second || !web.date[0]) {
        static const char days[] = "SunMonTueWedThuFriSat", months[] = "JanFebMarAprMayJunJulAugSepOctNovDec";
        web.second = second;
        struct tm t = utc(clock_ms());
        snprintf(web.date, sizeof web.date, "Date: %.3s, %02d %.3s %04d %02d:%02d:%02d GMT\r\n", days + 3 * t.tm_wday, t.tm_mday,
                 months + 3 * t.tm_mon, (t.tm_year + 1900) % 10000, t.tm_hour, t.tm_min, t.tm_sec);
    }
    return (view){web.date, 37};
}

static view request_header(view name) {
    for (size_t i = 0; i < cur.header_count; i++) {
        if (same_word(cur.headers[i].name, name)) return cur.headers[i].value;
    }
    return (view){0};
}

static bool origin_allowed(view origin) {
    view list = {web.origins.p, web.origins.n};
    while (list.n) {
        view one = {list.p + 1, strlen(list.p + 1)};
        if (same(one, LIT("*")) || same_word(one, origin)) return true;
        list.p += one.n + 2, list.n -= one.n + 2;
    }
    return false;
}

/* The start of an answer to the current request, up to and including the
 * empty line. */
static void put_head(int status, view type, size_t length) {
    buf *out = &cur.c->out;
    char line[96];
    if (status == 200) {
        put_view(out, LIT("HTTP/1.1 200 OK\r\n"));
    } else {
        int n = snprintf(line, sizeof line, "HTTP/1.1 %d %s\r\n", status, reason_of(status));
        put(out, line, (size_t)n);
    }
    if (type.n) {
        put_view(out, LIT("Content-Type: "));
        put_view(out, type);
        put_view(out, LIT("\r\n"));
    }
    if (status != 204 && status != 304) {
        put_view(out, LIT("Content-Length: "));
        put_int(out, (int64_t)length);
        put_view(out, LIT("\r\n"));
    }
    put_view(out, date_line());
    if (!cur.keep) put_view(out, LIT("Connection: close\r\n"));
    if (web.origins.n) {
        view origin = request_header(LIT("origin"));
        if (origin.n && origin_allowed(origin)) {
            put_view(out, LIT("Access-Control-Allow-Origin: "));
            put_view(out, origin);
            put_view(out, LIT("\r\nVary: Origin\r\n"));
        }
    }
    put_view(out, (view){cur.extra.p, cur.extra.n});
    put_view(out, LIT("X-Content-Type-Options: nosniff\r\n\r\n"));
}

static bool is_head(void) {
    return same(cur.method, LIT("HEAD"));
}

static void answer(int status, view type, view body) {
    cur.answered = true;
    if (cur.c->gone) return;
    put_head(status, type, body.n);
    if (!is_head() && status != 204 && status != 304) put_view(&cur.c->out, body);
}

/* An answer from the program. */
static void respond(view type, view body, AT) {
    if ((cur.event != REQUEST && cur.event != OPENING) || !cur.c) fail_with("there is no request to answer", at);
    if (cur.answered || cur.accepted) fail_with("this request was already answered", at);
    answer(cur.status, type, body);
}

static void plain_answer(int status) {
    const char *reason = reason_of(status);
    answer(status, LIT("text/plain; charset=utf-8"), (view){reason, strlen(reason)});
}

/* ----- WebSocket ----- */

static uint32_t rotate(uint32_t x, int by) {
    return x << by | x >> (32 - by);
}

/* The answer that proves a WebSocket handshake was understood: base64 of the
 * SHA-1 of the key and a fixed text. */
static void socket_proof(view key, char out[28]) {
    unsigned char block[128] = {0}, digest[21] = {0};
    static const char magic[] = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    memcpy(block, key.p, 24);
    memcpy(block + 24, magic, 36);
    block[60] = 0x80;
    block[126] = 480 >> 8;
    block[127] = 480 & 255;
    uint32_t h[5] = {0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0};
    for (int part = 0; part < 2; part++) {
        uint32_t w[80], a = h[0], b = h[1], c = h[2], d = h[3], e = h[4];
        for (int i = 0; i < 16; i++) {
            const unsigned char *p = block + part * 64 + i * 4;
            w[i] = (uint32_t)p[0] << 24 | (uint32_t)p[1] << 16 | (uint32_t)p[2] << 8 | p[3];
        }
        for (int i = 16; i < 80; i++) w[i] = rotate(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
        for (int i = 0; i < 80; i++) {
            uint32_t f = i < 20 ? ((b & c) | (~b & d)) + 0x5A827999
                : i < 40        ? (b ^ c ^ d) + 0x6ED9EBA1
                : i < 60        ? ((b & c) | (b & d) | (c & d)) + 0x8F1BBCDC
                                : (b ^ c ^ d) + 0xCA62C1D6;
            uint32_t next = rotate(a, 5) + f + e + w[i];
            e = d, d = c, c = rotate(b, 30), b = a, a = next;
        }
        h[0] += a, h[1] += b, h[2] += c, h[3] += d, h[4] += e;
    }
    for (int i = 0; i < 20; i++) digest[i] = (unsigned char)(h[i / 4] >> (24 - i % 4 * 8));
    static const char letters[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    for (int i = 0; i < 7; i++) {
        const unsigned char *p = digest + i * 3;
        out[i * 4] = letters[p[0] >> 2];
        out[i * 4 + 1] = letters[(p[0] & 3) << 4 | p[1] >> 4];
        out[i * 4 + 2] = letters[(p[1] & 15) << 2 | p[2] >> 6];
        out[i * 4 + 3] = letters[p[2] & 63];
    }
    out[27] = '=';
}

static bool valid_utf8(view v) {
    const unsigned char *p = (const unsigned char *)v.p, *end = p + v.n;
    while (p < end) {
        if (end - p >= 8) {
            uint64_t word;
            memcpy(&word, p, 8);
            if (!(word & 0x8080808080808080u)) {
                p += 8;
                continue;
            }
        }
        unsigned c = *p;
        int more = c < 0x80 ? 0 : c >= 0xC2 && c < 0xE0 ? 1 : c >= 0xE0 && c < 0xF0 ? 2 : c >= 0xF0 && c < 0xF5 ? 3 : -1;
        if (more < 0 || end - p <= more) return false;
        for (int i = 1; i <= more; i++) {
            if ((p[i] & 0xC0) != 0x80) return false;
        }
        if ((c == 0xE0 && p[1] < 0xA0) || (c == 0xED && p[1] > 0x9F) || (c == 0xF0 && p[1] < 0x90) || (c == 0xF4 && p[1] > 0x8F)) {
            return false;
        }
        p += more + 1;
    }
    return true;
}

static size_t frame_head(unsigned char head[10], int opcode, size_t n) {
    head[0] = (unsigned char)(0x80 | opcode);
    if (n < 126) {
        head[1] = (unsigned char)n;
        return 2;
    }
    if (n < 65536) {
        head[1] = 126;
        head[2] = (unsigned char)(n >> 8);
        head[3] = (unsigned char)n;
        return 4;
    }
    head[1] = 127;
    for (int i = 0; i < 8; i++) head[2 + i] = (unsigned char)((uint64_t)n >> (56 - 8 * i));
    return 10;
}

static void put_frame(conn *c, int opcode, view v) {
    unsigned char head[10];
    size_t n = frame_head(head, opcode, v.n);
    put(&c->out, head, n);
    put_view(&c->out, v);
}

/* Say goodbye and close once that is written. */
static void close_socket_with(conn *c, int code) {
    if (c->close_after || c->gone) return;
    char reason[2] = {(char)(code >> 8), (char)code};
    put_frame(c, 8, (view){reason, 2});
    c->close_after = true;
    flush_later(c);
}

/* Complete the handshake of the connection that is being opened. */
static void accept_socket(void) {
    conn *c = cur.c;
    if (cur.accepted || cur.answered || !cur.accept || c->gone) return;
    cur.accepted = true;
    char proof[28];
    socket_proof(request_header(LIT("sec-websocket-key")), proof);
    put_view(&c->out, LIT("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: "));
    put(&c->out, proof, sizeof proof);
    put_view(&c->out, LIT("\r\n"));
    put_view(&c->out, (view){cur.extra.p, cur.extra.n});
    put_view(&c->out, LIT("\r\n"));
    c->target = c_string(cur.target);
    c->target_len = cur.target.n;
    c->kind = SOCKET_OPEN;
    c->previous_socket = NULL;
    c->next_socket = web.sockets;
    if (web.sockets) web.sockets->previous_socket = c;
    web.sockets = c;
    flush_later(c);
}

static void set_target(view target) {
    cur.target = target;
    const char *mark = memchr(target.p, '?', target.n);
    cur.path = (view){target.p, mark ? (size_t)(mark - target.p) : target.n};
    cur.query = mark ? (view){mark + 1, target.n - cur.path.n - 1} : LIT("");
}

static void socket_event(conn *c, enum event event, view body) {
    cur.event = event;
    cur.c = c;
    cur.body = body;
    cur.method = LIT("");
    set_target((view){c->target, c->target_len});
}

/* Take the next message out of the input. 1: an event, 0: nothing yet. */
static int read_frame(conn *c) {
    for (;;) {
        view in = input(c);
        if (in.n < 2 || c->close_after) return 0;
        const unsigned char *p = (const unsigned char *)in.p;
        int opcode = p[0] & 15;
        bool final = p[0] >> 7, control = opcode >= 8;
        uint64_t n = p[1] & 127;
        size_t head = 2;
        if ((p[0] & 0x70) || !(p[1] & 0x80) || (opcode > 2 && opcode < 8) || opcode > 10 || (control && (!final || n > 125))) {
            close_socket_with(c, 1002);
            return 0;
        }
        if (n >= 126) {
            size_t bytes = n == 126 ? 2 : 8;
            if (in.n < 2 + bytes) return 0;
            n = 0;
            for (size_t i = 0; i < bytes; i++) n = n << 8 | p[2 + i];
            head += bytes;
        }
        if (n > MAX_BODY || c->message.n + n > MAX_BODY) {
            close_socket_with(c, 1009);
            return 0;
        }
        head += 4;
        if (in.n < head + n) return 0;
        unsigned char *data = (unsigned char *)c->in.p + c->in_start + head, mask[8];
        memcpy(mask, data - 4, 4);
        memcpy(mask + 4, mask, 4);
        uint64_t wide;
        memcpy(&wide, mask, 8);
        size_t i = 0;
        for (; i + 8 <= n; i += 8) {
            uint64_t word;
            memcpy(&word, data + i, 8);
            word ^= wide;
            memcpy(data + i, &word, 8);
        }
        for (; i < n; i++) data[i] ^= mask[i & 7];
        view body = {(const char *)data, (size_t)n};
        size_t whole = head + (size_t)n;
        if (control) {
            c->in_start += whole;
            if (opcode == 9) {
                put_frame(c, 10, body);
                flush_later(c);
            } else if (opcode == 8) {
                close_socket_with(c, 1000);
                return 0;
            }
            if (c->gone) return 0;
            continue;
        }
        if ((opcode == 0) != (c->fragments != 0)) {
            close_socket_with(c, 1002);
            return 0;
        }
        if (opcode) c->fragments = opcode;
        if (!final || opcode == 0) {
            put_view(&c->message, body);
            c->in_start += whole;
            if (!final) continue;
            body = (view){c->message.p ? c->message.p : "", c->message.n};
            whole = 0;
        }
        bool text = c->fragments == 1;
        c->fragments = 0;
        if (text && !valid_utf8(body)) {
            close_socket_with(c, 1007);
            return 0;
        }
        socket_event(c, MESSAGE, body);
        cur.consumed = whole;
        return 1;
    }
}

/* ----- requests ----- */

static bool token_char(char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || (c && strchr("!#$%&'*+-.^_`|~", c));
}

/* Whether a comma-separated header has this word. */
static bool lists(view value, view word) {
    while (value.n) {
        const char *comma = memchr(value.p, ',', value.n);
        size_t n = comma ? (size_t)(comma - value.p) : value.n;
        if (same_word(trimmed((view){value.p, n}), word)) return true;
        value.p += n + (comma != NULL), value.n -= n + (comma != NULL);
    }
    return false;
}

/* Undo chunked encoding in place. 1: complete, 0: not yet, -1: broken,
 * -2: too long. */
static int read_chunks(char *start, size_t n, view *body, size_t *consumed) {
    size_t from = 0, to = 0;
    for (int pass = 0; pass < 2; pass++) {
        /* First see whether all of it is there, then move it. */
        from = to = 0;
        for (;;) {
            size_t size = 0, digits = 0;
            while (from < n && hex_digit(start[from]) >= 0) {
                if (++digits > 8) return -2;
                size = size * 16 + (size_t)hex_digit(start[from++]);
            }
            size_t line = from;
            while (from < n && start[from] != '\n') from++;
            if (from == n) return n - line > 1024 ? -1 : 0;
            if (!digits || from == line || start[from - 1] != '\r') return -1;
            if (start[line] != '\r' && start[line] != ';' && start[line] != ' ') return -1;
            from++;
            if (!size) break;
            if (to + size > MAX_BODY) return -2;
            if (n - from < size + 2) return 0;
            if (start[from + size] != '\r' || start[from + size + 1] != '\n') return -1;
            if (pass) memmove(start + to, start + from, size);
            from += size + 2, to += size;
        }
        /* Trailers, up to an empty line. */
        for (;;) {
            size_t line = from;
            while (from < n && start[from] != '\n') from++;
            if (from == n) return n - line > 8192 ? -1 : 0;
            from++;
            if (from - line == 2 && start[line] == '\r') break;
            if (from - line < 2) return -1;
        }
    }
    *body = (view){start, to};
    *consumed = from;
    return 1;
}

static void clear_event(void) {
    cur.c = NULL;
    cur.event = NOTHING;
    cur.consumed = cur.header_count = cur.param_count = cur.extra.n = 0;
    cur.status = 200;
    cur.answered = cur.accept = cur.accepted = cur.other_method = false;
    cur.body = cur.method = cur.target = cur.path = cur.query = LIT("");
}

/* Refuse a request that cannot be understood, and the connection with it. */
static int refuse(conn *c, int status) {
    cur.c = c;
    cur.event = REQUEST;
    cur.keep = false;
    cur.header_count = 0;
    cur.method = LIT("");
    plain_answer(status);
    c->close_after = true;
    c->in_start = c->in.n;
    return 0;
}

/* Take the next request out of the input. 1: an event, 0: nothing yet. */
static int read_request(conn *c) {
    /* Clients may put empty lines between requests. */
    while (c->in_start < c->in.n && (c->in.p[c->in_start] == '\r' || c->in.p[c->in_start] == '\n')) c->in_start++;
    view in = input(c);
    if (!in.n) return 0;
    size_t from = c->scanned > c->in_start + 3 ? c->scanned - c->in_start - 3 : 0;
    const char *stop = find_bytes((view){in.p + from, in.n - from}, LIT("\r\n\r\n"));
    if (!stop) {
        c->scanned = c->in.n;
        return in.n > MAX_HEAD ? refuse(c, 431) : 0;
    }
    size_t head = (size_t)(stop - in.p) + 4;
    if (head > MAX_HEAD) return refuse(c, 431);

    /* Request line. */
    const char *p = in.p, *line = memchr(p, '\r', head);
    const char *space = memchr(p, ' ', (size_t)(line - p));
    if (!space || line[1] != '\n') return refuse(c, 400);
    cur.method = (view){p, (size_t)(space - p)};
    for (const char *m = p; m < space; m++) {
        if (!token_char(*m)) return refuse(c, 400);
    }
    const char *target = space + 1, *second = memchr(target, ' ', (size_t)(line - target));
    if (!second || line - second != 9 || memcmp(second + 1, "HTTP/", 5)) return refuse(c, 400);
    if (memcmp(second + 6, "1.", 2)) return refuse(c, 505);
    bool old = second[8] == '0';
    view t = {target, (size_t)(second - target)};
    for (size_t i = 0; i < t.n; i++) {
        if ((unsigned char)t.p[i] <= 0x20 || t.p[i] == 0x7f) return refuse(c, 400);
    }
    if (t.n > 7 && same_word((view){t.p, 7}, LIT("http://"))) {
        const char *slash = memchr(t.p + 7, '/', t.n - 7);
        t = slash ? (view){slash, t.n - (size_t)(slash - t.p)} : LIT("/");
    }
    if (!t.n || (t.p[0] != '/' && !same(t, LIT("*")))) return refuse(c, 400);

    /* Headers. */
    cur.header_count = 0;
    view length = {0}, coding = {0}, connection = {0}, upgrade = {0}, expect = {0};
    int hosts = 0;
    for (p = line + 2; p < stop + 2;) {
        const char *end = memchr(p, '\n', (size_t)(stop + 2 - p));
        if (!end || end == p || end[-1] != '\r') return refuse(c, 400);
        const char *colon = p;
        while (token_char(*colon)) colon++;
        if (*colon != ':' || colon == p) return refuse(c, 400);
        view name = {p, (size_t)(colon - p)}, value = trimmed((view){colon + 1, (size_t)(end - colon - 2)});
        for (size_t i = 0; i < value.n; i++) {
            if ((unsigned char)value.p[i] < 0x20 && value.p[i] != '\t') return refuse(c, 400);
        }
        if (cur.header_count == MAX_HEADERS) return refuse(c, 431);
        cur.headers[cur.header_count++] = (header){name, value};
        switch (name.n) {
        case 4: hosts += same_word(name, LIT("host")); break;
        case 6: if (same_word(name, LIT("expect"))) expect = value; break;
        case 7: if (same_word(name, LIT("upgrade"))) upgrade = value; break;
        case 10: if (same_word(name, LIT("connection"))) connection = value; break;
        case 14:
            if (same_word(name, LIT("content-length"))) {
                /* Two lengths mean that someone before us may disagree on
                   where this request ends. */
                if (length.p && !same(length, value)) return refuse(c, 400);
                length = value;
            }
            break;
        case 17:
            if (same_word(name, LIT("transfer-encoding"))) {
                if (coding.p) return refuse(c, 400);
                coding = value;
            }
            break;
        default: break;
        }
        p = end + 1;
    }
    if (hosts > 1 || (!hosts && !old)) return refuse(c, 400);

    /* Body. */
    size_t after = c->in_start + head;
    cur.body = LIT("");
    cur.consumed = head;
    bool waiting = false;
    if (coding.p) {
        if (length.p || old) return refuse(c, 400);
        if (!same_word(coding, LIT("chunked"))) return refuse(c, 501);
        size_t used;
        int state = read_chunks(c->in.p + after, c->in.n - after, &cur.body, &used);
        if (state == -1) return refuse(c, 400);
        if (state == -2 || (!state && c->in.n - after > MAX_BODY + MAX_BODY / 4)) return refuse(c, 413);
        waiting = !state;
        if (state) cur.consumed += used;
    } else if (length.p) {
        int64_t n;
        if (!length.n || length.p[0] < '0' || length.p[0] > '9' || !parse_int(length, &n)) return refuse(c, 400);
        if ((uint64_t)n > MAX_BODY) return refuse(c, 413);
        waiting = c->in.n - after < (size_t)n;
        cur.body = (view){c->in.p + after, waiting ? 0 : (size_t)n};
        cur.consumed += (size_t)n;
    }
    if (waiting) {
        if (expect.n && c->in.n == after && !pending(c)) {
            if (!same_word(expect, LIT("100-continue"))) return refuse(c, 400);
            put_view(&c->out, LIT("HTTP/1.1 100 Continue\r\n\r\n"));
        }
        /* The head is read again once more has come. */
        return 0;
    }
    cur.c = c;
    cur.event = REQUEST;
    cur.keep = old ? lists(connection, LIT("keep-alive")) : !connection.p || !lists(connection, LIT("close"));
    set_target(t);

    if (upgrade.p && lists(upgrade, LIT("websocket")) && lists(connection, LIT("upgrade"))) {
        view key = request_header(LIT("sec-websocket-key")), origin = request_header(LIT("origin"));
        if (!same(cur.method, LIT("GET")) || key.n != 24 || !same(request_header(LIT("sec-websocket-version")), LIT("13"))) {
            return refuse(c, 400);
        }
        /* Browsers let any website open a WebSocket with the visitor's
           cookies, so only pages of this server are welcome by default. */
        if (origin.n) {
            const char *host = find_bytes(origin, LIT("://"));
            view from_host = host ? (view){host + 3, origin.n - (size_t)(host + 3 - origin.p)} : origin;
            if (!same_word(from_host, request_header(LIT("host"))) && !origin_allowed(origin)) return refuse(c, 403);
        }
        cur.event = OPENING;
        cur.keep = false;
    } else if (web.origins.n && same(cur.method, LIT("OPTIONS")) && request_header(LIT("access-control-request-method")).n) {
        /* A browser asks whether a page of another site may send this. */
        view origin = request_header(LIT("origin")), headers = request_header(LIT("access-control-request-headers"));
        if (origin_allowed(origin)) {
            put_view(&cur.extra, LIT("Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE\r\nAccess-Control-Max-Age: 600\r\n"));
            if (headers.n) {
                put_view(&cur.extra, LIT("Access-Control-Allow-Headers: "));
                put_view(&cur.extra, headers);
                put_view(&cur.extra, LIT("\r\n"));
            }
            answer(204, LIT(""), LIT(""));
        }
    }
    return 1;
}

/* Close the books on the event that the program just handled. */
static void finish(void) {
    conn *c = cur.c;
    if (c) {
        if (!c->gone) {
            if (cur.event == OPENING) accept_socket();
            if ((cur.event == REQUEST || cur.event == OPENING) && !cur.answered && !cur.accepted) {
                plain_answer(cur.other_method ? 405 : 404);
            }
            if ((cur.event == REQUEST || cur.event == OPENING) && !cur.accepted && !cur.keep) c->close_after = true;
            if (cur.event == MESSAGE && !cur.consumed) {
                c->message.n = 0;
                if (c->message.cap > 1024 * 1024) {
                    free(c->message.p);
                    c->message = (buf){0};
                }
            }
            c->in_start += cur.consumed;
            c->since = web.now;
        }
        cur.c = NULL;
        if (!c->gone) enqueue(c);
        release(c);
    }
    clear_event();
}

/* Look for the next event of one connection. */
static bool advance(conn *c) {
    if (c->gone) {
        if (c->tell_closed) {
            c->tell_closed = false;
            socket_event(c, CLOSED, LIT(""));
            return true;
        }
        release(c);
        return false;
    }
    if (c->kind == DRAINING) return false;
    if (pending(c) > OUT_PAUSE && !c->blocked) flush(c);
    if (c->gone) return false;
    if (!c->close_after && pending(c) <= OUT_PAUSE) {
        if (c->kind == SOCKET_OPEN ? read_frame(c) : read_request(c)) return true;
        clear_event();
        if (c->gone) return false;
    }
    if (c->ended && pending(c) <= OUT_PAUSE) c->close_after = true;
    if (!c->blocked) flush(c);
    return false;
}

#ifndef _WIN32
static void stop_signal(int signal) {
    (void)signal;
    web.stopping = true;
}
#endif

/* The program is about to stop with a panic: tell the client that waits. */
static void answer_panic(void) {
    if (cur.c && !cur.c->gone && (cur.event == REQUEST || cur.event == OPENING) && !cur.answered && !cur.accepted) {
        cur.extra.n = 0;
        cur.keep = false;
        plain_answer(500);
        flush(cur.c);
    }
}

int64_t qore_web_next(AT) {
    FIRST_THREAD(at);
    if (!web.listening) fail_with("call web::listen before web::next", at);
    finish();
    for (;;) {
        if (web.stopping) {
            for (uint32_t i = 0; i < web.slots; i++) {
                if (web.conns[i]) flush(web.conns[i]);
            }
            db_save();
            return 0;
        }
        while (web.ready) {
            conn *c = web.ready;
            web.ready = c->next_ready;
            if (!web.ready) web.ready_end = &web.ready;
            c->queued = false;
            if (!advance(c)) continue;
            if (cur.answered) {
                finish();
                continue;
            }
            return 1;
        }
        if (web.every && steady_ms() >= web.next_tick) {
            /* Ticks that were missed are not made up for. */
            int64_t now = steady_ms();
            web.next_tick += web.every;
            if (web.next_tick <= now) web.next_tick = now + web.every;
            cur.event = TICK;
            return 1;
        }
        wait_for_events();
    }
}

/* Linux spreads connections over the sockets that listen on one port. Others,
   such as macOS, give all of them to one, so there the workers share a socket
   that is made before they start. It is bound by the first that listens. */
#if !defined __linux__ && !defined _WIN32
#define QORE_ONE_SOCKET 1
static int web_shared[2] = {NO_SOCKET, NO_SOCKET};
#endif

void qore_web_listen(int64_t port, AT) {
    FIRST_THREAD(at);
    if (web.listening) fail_with("web::listen was already called", at);
    if (port < 0 || port > 65535) fail_with("a port is a number from 0 to 65535", at);
#ifdef _WIN32
    WSADATA data;
    if (WSAStartup(MAKEWORD(2, 2), &data)) fail_with("cannot start networking", at);
#endif
    /* Other computers can connect only if the person who runs the program
       says so. */
    const char *host = getenv("HOST");
    if (!host || !*host) host = "127.0.0.1";
    char number[8];
    snprintf(number, sizeof number, "%d", (int)port);
    struct addrinfo wanted = {.ai_flags = AI_PASSIVE | AI_NUMERICHOST, .ai_socktype = SOCK_STREAM}, *found = NULL;
    if (strcmp(host, "localhost") == 0) host = "127.0.0.1";
    if (getaddrinfo(host, number, &wanted, &found) || !found) {
        /* Some systems set HOST to the computer's name. */
        if (getaddrinfo("127.0.0.1", number, &wanted, &found) || !found) fail_with("cannot find an address to listen on", at);
    }
#ifdef QORE_ONE_SOCKET
    web.fd = db.shared ? web_shared[found->ai_family == AF_INET6] : socket(found->ai_family, SOCK_STREAM, 0);
#else
    web.fd = socket(found->ai_family, SOCK_STREAM, 0);
#endif
    int yes = 1;
#ifdef _WIN32
    setsockopt(web.fd, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, (const char *)&yes, sizeof yes);
#else
    setsockopt(web.fd, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof yes);
#if defined SO_REUSEPORT && !defined QORE_ONE_SOCKET
    if (db.shared) setsockopt(web.fd, SOL_SOCKET, SO_REUSEPORT, &yes, sizeof yes);
#endif
#endif
    bool bound = web.fd != NO_SOCKET && !bind(web.fd, found->ai_addr, (socklen_t)found->ai_addrlen);
#ifdef QORE_ONE_SOCKET
    /* Another worker came first. */
    if (!bound && db.shared && web.fd != NO_SOCKET && errno == EINVAL) bound = true;
#endif
    if (!bound || listen(web.fd, 4096)) {
        char message[120];
#ifdef _WIN32
        int code = WSAGetLastError();
        const char *why = code == WSAEADDRINUSE || code == WSAEACCES ? "the port is in use" : "the system refused";
#else
        const char *why = strerror(errno);
#endif
        snprintf(message, sizeof message, "cannot listen on port %d: %s", (int)port, why);
        fail_with(message, at);
    }
    freeaddrinfo(found);
    struct sockaddr_storage address;
    socklen_t size = sizeof address;
    getsockname(web.fd, (struct sockaddr *)&address, &size);
    web.port = ntohs(address.ss_family == AF_INET6 ? ((struct sockaddr_in6 *)&address)->sin6_port
                                                   : ((struct sockaddr_in *)&address)->sin_port);
    nonblocking(web.fd);
#ifdef __linux__
    web.epoll = epoll_create1(EPOLL_CLOEXEC);
    struct epoll_event e = {.events = EPOLLIN};
    e.data.u64 = UINT64_MAX;
    if (web.epoll < 0 || epoll_ctl(web.epoll, EPOLL_CTL_ADD, web.fd, &e)) fail_with("cannot wait for connections", at);
#endif
#ifndef _WIN32
    /* Finish cleanly the first time, and at once the second time. */
    struct sigaction action = {0};
    action.sa_handler = stop_signal;
    action.sa_flags = (int)SA_RESETHAND;
    sigaction(SIGINT, &action, NULL);
    sigaction(SIGTERM, &action, NULL);
#endif
    web.ready_end = &web.ready;
    web.listening = true;
    set_now();
    clear_event();
    qore_on_fail = answer_panic;
}

/* ----- workers ----- */

#ifndef _WIN32
static void worker_ended(int number) { (void)number; }
#endif

void qore_web_workers(int64_t count, AT) {
    FIRST_THREAD(at);
    if (web.listening) fail_with("call web::workers before web::listen", at);
    if (count < 0 || count > 1024) fail_with("web::workers takes a number from 0 to 1024", at);
#ifdef _WIN32
    (void)at;
#else
    if (count == 0) count = sysconf(_SC_NPROCESSORS_ONLN);
    if (count > 1 && (db.file || db.count)) db.shared = true, db_check(at);
    db.shared = count > 1;
    fflush(stdout);
#ifdef QORE_ONE_SOCKET
    if (db.shared) web_shared[0] = socket(AF_INET, SOCK_STREAM, 0), web_shared[1] = socket(AF_INET6, SOCK_STREAM, 0);
#endif
    pid_t *workers = must(calloc((size_t)count, sizeof *workers));
    int64_t *started = must(calloc((size_t)count, sizeof *started));
    /* Signals that arrive while a worker starts are kept for later. */
    sigset_t stops, before;
    sigemptyset(&stops);
    sigaddset(&stops, SIGINT);
    sigaddset(&stops, SIGTERM);
    sigaddset(&stops, SIGCHLD);
    sigprocmask(SIG_BLOCK, &stops, &before);
    /* macOS only keeps this signal for later if something handles it. */
    signal(SIGCHLD, worker_ended);
    int status = 0;
    int64_t alive = 0;
    bool stopping = false;
    for (int64_t i = 0; i < count; i++) workers[i] = 0;
    for (;;) {
        for (int64_t i = 0; i < count && !stopping; i++) {
            if (workers[i]) continue;
            /* A worker that cannot run for a second waits before the next try. */
            if (started[i] && steady_ms() - started[i] < 1000) usleep(300000);
            started[i] = steady_ms();
            pid_t parent = getpid(), pid = fork();
            if (pid < 0) fail_with("cannot start a worker", at);
            if (pid == 0) {
#ifdef __linux__
                prctl(PR_SET_PDEATHSIG, SIGTERM);
                if (getppid() != parent) _exit(0);
#else
                (void)parent;
#endif
                signal(SIGCHLD, SIG_DFL);
                sigprocmask(SIG_SETMASK, &before, NULL);
                free(workers);
                free(started);
                worker_index = (int)i;
                return;
            }
            workers[i] = pid;
            alive++;
        }
        if (!alive) exit(status);
        int got = 0;
        sigwait(&stops, &got);
        if (got != SIGCHLD) {
            stopping = true;
            for (int64_t i = 0; i < count; i++) {
                if (workers[i]) kill(workers[i], SIGTERM);
            }
            continue;
        }
        int result;
        pid_t pid;
        while ((pid = waitpid(-1, &result, WNOHANG)) > 0) {
            for (int64_t i = 0; i < count; i++) {
                if (workers[i] != pid) continue;
                alive--;
                workers[i] = 0;
                if (WIFEXITED(result) && WEXITSTATUS(result) == 0) stopping = true;
                else if (!stopping) fprintf(stderr, "qore: worker %d stopped; starting another\n", (int)i);
            }
        }
        if (stopping) {
            /* One worker finished, so the program is over. */
            for (int64_t i = 0; i < count; i++) {
                if (workers[i]) kill(workers[i], SIGTERM);
            }
        }
    }
#endif
}

int64_t qore_web_worker(AT) {
    FIRST_THREAD(at);
    (void)at;
    return worker_index;
}

int64_t qore_web_port(AT) {
    FIRST_THREAD(at);
    (void)at;
    return web.port;
}

void qore_web_stop(AT) {
    FIRST_THREAD(at);
    (void)at;
    web.stopping = true;
}

void qore_web_every(int64_t ms, AT) {
    FIRST_THREAD(at);
    if (ms < 1) fail_with("web::every needs at least 1 millisecond", at);
    web.every = ms;
    web.next_tick = steady_ms() + ms;
}

int64_t qore_web_tick(AT) {
    FIRST_THREAD(at);
    (void)at;
    return cur.event == TICK;
}

void qore_web_allow(STR(origin), AT) {
    FIRST_THREAD(at);
    view v = VIEW(origin);
    if (!v.n || memchr(v.p, 0, v.n)) fail_with("web::allow needs an origin such as `https://example.com`, or `*`", at);
    put(&web.origins, "", 1);
    put_view(&web.origins, v);
    put(&web.origins, "", 1);
}

/* ----- routes ----- */

/* Whether a part of a path, which may have %-codes, is this text. */
static bool part_is(view part, view wanted, bool plus) {
    if (!memchr(part.p, '%', part.n) && !(plus && memchr(part.p, '+', part.n))) return same(part, wanted);
    buf plain = {0};
    url_decode(&plain, part, plus);
    bool result = same((view){plain.p ? plain.p : "", plain.n}, wanted);
    free(plain.p);
    return result;
}

/* `/users/:id` has a parameter, `/files/ *rest` takes everything left. */
static bool path_is(view pattern) {
    view path = cur.path;
    if (same(pattern, path)) {
        cur.param_count = 0;
        return true;
    }
    size_t count = 0;
    for (;;) {
        if (!pattern.n || !path.n || pattern.p[0] != '/' || path.p[0] != '/') return !pattern.n && !path.n && (cur.param_count = count, true);
        pattern.p++, pattern.n--, path.p++, path.n--;
        const char *slash = memchr(pattern.p, '/', pattern.n);
        view want = {pattern.p, slash ? (size_t)(slash - pattern.p) : pattern.n};
        slash = memchr(path.p, '/', path.n);
        view have = {path.p, slash ? (size_t)(slash - path.p) : path.n};
        if (want.n && (want.p[0] == ':' || want.p[0] == '*')) {
            if (want.p[0] == '*') have = path;
            if (!have.n && want.p[0] == ':') return false;
            if (count == MAX_PARAMS) return false;
            cur.param_names[count] = (view){want.p + 1, want.n - 1};
            cur.params[count++] = have;
            if (want.p[0] == '*') {
                cur.param_count = count;
                return true;
            }
        } else if (!part_is(have, want, false)) {
            return false;
        }
        pattern.p += want.n, pattern.n -= want.n;
        path.p += have.n, path.n -= have.n;
    }
}

static int64_t route(view method, view pattern) {
    if (cur.event != REQUEST || cur.answered || !path_is(pattern)) return 0;
    if (same(method, cur.method) || (is_head() && same(method, LIT("GET")))) return 1;
    cur.other_method = true;
    return 0;
}

int64_t qore_web_route(STR(method), STR(path), AT) {
    FIRST_THREAD(at);
    (void)at;
    return route(VIEW(method), VIEW(path));
}

#define ROUTE(name, method) \
    int64_t qore_web_##name(STR(path), AT) { \
        (void)at; \
        return route(LIT(method), VIEW(path)); \
    }
ROUTE(get, "GET")
ROUTE(post, "POST")
ROUTE(put, "PUT")
ROUTE(patch, "PATCH")
ROUTE(delete, "DELETE")

int64_t qore_web_opened(STR(path), AT) {
    FIRST_THREAD(at);
    (void)at;
    if (cur.event != OPENING || cur.answered || !path_is(VIEW(path))) return 0;
    cur.accept = true;
    return 1;
}

int64_t qore_web_message(STR(path), AT) {
    FIRST_THREAD(at);
    (void)at;
    return cur.event == MESSAGE && path_is(VIEW(path));
}

int64_t qore_web_closed(STR(path), AT) {
    FIRST_THREAD(at);
    (void)at;
    return cur.event == CLOSED && path_is(VIEW(path));
}

/* ----- reading a request ----- */

static qore_heap *decoded_text(view v, bool plus, AT) {
    if (!memchr(v.p, '%', v.n) && !(plus && memchr(v.p, '+', v.n))) return new_text(v, at);
    buf plain = {0};
    url_decode(&plain, v, plus);
    qore_heap *h = new_text((view){plain.p, plain.n}, at);
    free(plain.p);
    return h;
}

/* A value in `a=1&b=2`, or nothing. */
static view field_of(view s, view name) {
    while (s.n) {
        const char *end = memchr(s.p, '&', s.n);
        view pair = {s.p, end ? (size_t)(end - s.p) : s.n};
        const char *equals = memchr(pair.p, '=', pair.n);
        view key = {pair.p, equals ? (size_t)(equals - pair.p) : pair.n};
        if (part_is(key, name, true)) return equals ? (view){equals + 1, pair.n - key.n - 1} : LIT("");
        s.p += pair.n + (end != NULL), s.n -= pair.n + (end != NULL);
    }
    return LIT("");
}

qore_heap *qore_web_method(AT) {
    FIRST_THREAD(at);
    return new_text(cur.method, at);
}

qore_heap *qore_web_path(AT) {
    FIRST_THREAD(at);
    return decoded_text(cur.path, false, at);
}

qore_heap *qore_web_body(AT) {
    FIRST_THREAD(at);
    return new_text(cur.body, at);
}

qore_heap *qore_web_ip(AT) {
    FIRST_THREAD(at);
    return new_text(cur.c ? (view){cur.c->ip, strlen(cur.c->ip)} : LIT(""), at);
}

qore_heap *qore_web_param(STR(name), AT) {
    FIRST_THREAD(at);
    view wanted = VIEW(name);
    for (size_t i = 0; i < cur.param_count; i++) {
        if (same(cur.param_names[i], wanted)) return decoded_text(cur.params[i], false, at);
    }
    fail_about("the route has no parameter", wanted, NULL, at);
    return NULL;
}

qore_heap *qore_web_query(STR(name), AT) {
    FIRST_THREAD(at);
    return decoded_text(field_of(cur.query, VIEW(name)), true, at);
}

qore_heap *qore_web_form(STR(name), AT) {
    FIRST_THREAD(at);
    return decoded_text(field_of(cur.body, VIEW(name)), true, at);
}

qore_heap *qore_web_header(STR(name), AT) {
    FIRST_THREAD(at);
    return new_text(request_header(VIEW(name)), at);
}

qore_heap *qore_web_cookie(STR(name), AT) {
    FIRST_THREAD(at);
    view wanted = VIEW(name);
    for (size_t i = 0; i < cur.header_count; i++) {
        if (!same_word(cur.headers[i].name, LIT("cookie"))) continue;
        view s = cur.headers[i].value;
        while (s.n) {
            const char *end = memchr(s.p, ';', s.n);
            view pair = {s.p, end ? (size_t)(end - s.p) : s.n};
            s.p += pair.n + (end != NULL), s.n -= pair.n + (end != NULL);
            pair = trimmed(pair);
            const char *equals = memchr(pair.p, '=', pair.n);
            if (equals && same((view){pair.p, (size_t)(equals - pair.p)}, wanted)) {
                return decoded_text((view){equals + 1, (size_t)(pair.p + pair.n - equals - 1)}, false, at);
            }
        }
    }
    return new_text(LIT(""), at);
}

/* ----- answering ----- */

void qore_web_status(int64_t status, AT) {
    FIRST_THREAD(at);
    if (status < 200 || status > 599) fail_with("an HTTP status is a number from 200 to 599", at);
    cur.status = (int)status;
}

/* Line breaks in a header would let a visitor write headers of their own. */
static void put_header(view name, view value, AT) {
    bool fine = name.n > 0;
    for (size_t i = 0; i < name.n; i++) fine &= token_char(name.p[i]);
    for (size_t i = 0; i < value.n; i++) fine &= (unsigned char)value.p[i] >= 0x20 && value.p[i] != 0x7f;
    if (!fine) fail_about("invalid header", name, NULL, at);
    put_view(&cur.extra, name);
    put(&cur.extra, ": ", 2);
    put_view(&cur.extra, value);
    put(&cur.extra, "\r\n", 2);
}

void qore_web_set_header(STR(name), STR(value), AT) {
    FIRST_THREAD(at);
    put_header(VIEW(name), VIEW(value), at);
}

void qore_web_set_cookie(STR(name), STR(value), int64_t seconds, AT) {
    FIRST_THREAD(at);
    static const char hex[] = "0123456789ABCDEF";
    view n = VIEW(name), v = VIEW(value);
    bool fine = n.n > 0;
    for (size_t i = 0; i < n.n; i++) fine &= token_char(n.p[i]);
    if (!fine) fail_about("invalid cookie name", n, NULL, at);
    buf line = {0};
    put_view(&line, n);
    put(&line, "=", 1);
    for (size_t i = 0; i < v.n; i++) {
        unsigned char c = (unsigned char)v.p[i];
        char code[3] = {'%', hex[c >> 4], hex[c & 15]};
        if (c <= 0x20 || c >= 0x7f || strchr("\",;\\%", c)) put(&line, code, 3);
        else put(&line, &v.p[i], 1);
    }
    put_view(&line, LIT("; Path=/; HttpOnly; SameSite=Lax; Max-Age="));
    put_int(&line, seconds);
    put_header(LIT("Set-Cookie"), (view){line.p, line.n}, at);
    free(line.p);
}

void qore_web_text(STR(body), AT) {
    FIRST_THREAD(at);
    respond(LIT("text/plain; charset=utf-8"), VIEW(body), at);
}

void qore_web_html(STR(body), AT) {
    FIRST_THREAD(at);
    respond(LIT("text/html; charset=utf-8"), VIEW(body), at);
}

void qore_web_json(STR(body), AT) {
    FIRST_THREAD(at);
    respond(LIT("application/json"), VIEW(body), at);
}

void qore_web_answer(STR(type), STR(body), AT) {
    FIRST_THREAD(at);
    view t = VIEW(type);
    for (size_t i = 0; i < t.n; i++) {
        if ((unsigned char)t.p[i] < 0x20) fail_with("invalid content type", at);
    }
    respond(t, VIEW(body), at);
}

void qore_web_redirect(STR(url), AT) {
    FIRST_THREAD(at);
    put_header(LIT("Location"), VIEW(url), at);
    if (cur.status == 200) cur.status = 303;
    respond(LIT(""), LIT(""), at);
}

/* ----- files ----- */

static view type_of(view path) {
    static const struct {
        const char *end, *type;
    } types[] = {
        {".html", "text/html; charset=utf-8"},
        {".css", "text/css; charset=utf-8"},
        {".js", "text/javascript; charset=utf-8"},
        {".mjs", "text/javascript; charset=utf-8"},
        {".json", "application/json"},
        {".svg", "image/svg+xml"},
        {".png", "image/png"},
        {".jpg", "image/jpeg"},
        {".jpeg", "image/jpeg"},
        {".gif", "image/gif"},
        {".webp", "image/webp"},
        {".avif", "image/avif"},
        {".ico", "image/x-icon"},
        {".woff2", "font/woff2"},
        {".woff", "font/woff"},
        {".ttf", "font/ttf"},
        {".txt", "text/plain; charset=utf-8"},
        {".md", "text/plain; charset=utf-8"},
        {".xml", "application/xml"},
        {".pdf", "application/pdf"},
        {".wasm", "application/wasm"},
        {".mp4", "video/mp4"},
        {".webm", "video/webm"},
        {".mp3", "audio/mpeg"},
        {".webmanifest", "application/manifest+json"},
    };
    for (size_t i = 0; i < sizeof types / sizeof types[0]; i++) {
        size_t n = strlen(types[i].end);
        if (path.n > n && same_word((view){path.p + path.n - n, n}, (view){types[i].end, n})) {
            return (view){types[i].type, strlen(types[i].type)};
        }
    }
    return LIT("application/octet-stream");
}

/* Small files stay in memory until they change. */
typedef struct {
    char *path, *content;
    size_t size;
    int64_t changed;
} cached;

#define CACHE_SLOTS 256
#define CACHE_FILE (256 * 1024)
static cached files[CACHE_SLOTS];

/* `bytes=a-b` of a file with `size` bytes. */
static bool parse_range(view range, size_t size, size_t *from, size_t *to) {
    if (range.n < 8 || memcmp(range.p, "bytes=", 6) || memchr(range.p, ',', range.n)) return false;
    view first = {range.p + 6, range.n - 6};
    const char *dash = memchr(first.p, '-', first.n);
    if (!dash) return false;
    view last = {dash + 1, first.n - (size_t)(dash + 1 - first.p)};
    first.n = (size_t)(dash - first.p);
    int64_t a = 0, b = (int64_t)size - 1;
    if (first.n && !parse_int(first, &a)) return false;
    if (last.n && !parse_int(last, &b)) return false;
    if (!first.n) {
        if (!last.n || b <= 0) return false;
        a = b < (int64_t)size ? (int64_t)size - b : 0;
        b = (int64_t)size - 1;
    }
    if (b >= (int64_t)size) b = (int64_t)size - 1;
    if (a < 0 || a > b) return false;
    *from = (size_t)a, *to = (size_t)b + 1;
    return true;
}

/* Answer with a file. False if there is none. */
static bool send_file(const char *path, AT) {
    file_info info;
    if (!find_file(path, &info) || (info.st_mode & S_IFMT) != S_IFREG) return false;
    if (cur.event != REQUEST || cur.answered) fail_with("there is no request to answer", at);
    view name = {path, strlen(path)};
    size_t size = (size_t)info.st_size;
    char tag[64];
    int tag_len = snprintf(tag, sizeof tag, "\"%llx-%llx\"", (unsigned long long)info.st_mtime, (unsigned long long)size);
    view etag = {tag, (size_t)tag_len};
    put_header(LIT("ETag"), etag, at);
    put_header(LIT("Cache-Control"), LIT("no-cache"), at);
    if (cur.status == 200 && same(request_header(LIT("if-none-match")), etag)) {
        answer(304, LIT(""), LIT(""));
        return true;
    }
    size_t from = 0, to = size;
    view range = request_header(LIT("range"));
    if (range.n && cur.status == 200 && !request_header(LIT("if-range")).n && parse_range(range, size, &from, &to)) {
        char text[96];
        int n = snprintf(text, sizeof text, "bytes %zu-%zu/%zu", from, to - 1, size);
        put_header(LIT("Content-Range"), (view){text, (size_t)n}, at);
        cur.status = 206;
    }
    cached *slot = &files[hash_bytes(name) % CACHE_SLOTS];
    if (slot->path && slot->size == size && slot->changed == (int64_t)info.st_mtime && strcmp(slot->path, path) == 0) {
        answer(cur.status, type_of(name), (view){slot->content + from, to - from});
        return true;
    }
    FILE *f = open_file(path, "rb");
    if (!f) return false;
    buf *out = &cur.c->out;
    size_t before = out->n;
    cur.answered = true;
    put_head(cur.status, type_of(name), to - from);
    size_t start = out->n, wanted = is_head() ? 0 : to - from;
    room(out, wanted);
    if (from) {
#ifdef _WIN32
        _fseeki64(f, (long long)from, SEEK_SET);
#else
        fseeko(f, (off_t)from, SEEK_SET);
#endif
    }
    size_t got = fread(out->p + start, 1, wanted, f);
    fclose(f);
    if (got != wanted) {
        /* It changed while it was read. */
        out->n = before;
        cur.extra.n = 0;
        plain_answer(500);
        return true;
    }
    out->n += got;
    /* A file changed within this second may change again without a new time. */
    if (wanted == size && size <= CACHE_FILE && clock_ms() / 1000 > (int64_t)info.st_mtime + 1) {
        free(slot->path);
        free(slot->content);
        *slot = (cached){c_string(name), must(malloc(size + 1)), size, (int64_t)info.st_mtime};
        memcpy(slot->content, out->p + start, size);
    }
    return true;
}

int64_t qore_web_file(STR(path), AT) {
    FIRST_THREAD(at);
    char *p = path_string(VIEW(path), at);
    bool found = send_file(p, at);
    free(p);
    return found;
}

/* Names that leave the folder, hidden files and Windows devices or streams
 * are not for visitors. */
static bool safe_path(view path) {
    if (!path.n || path.p[0] != '/') return false;
    for (size_t i = 0; i < path.n; i++) {
        char c = path.p[i];
        if ((unsigned char)c < 0x20 || c == '\\' || c == ':') return false;
        if (c == '/' && i + 1 < path.n && (path.p[i + 1] == '.' || path.p[i + 1] == '/')) return false;
    }
    return true;
}

int64_t qore_web_files(STR(folder), AT) {
    FIRST_THREAD(at);
    if (cur.event != REQUEST || cur.answered || !(same(cur.method, LIT("GET")) || is_head())) return 0;
    web.decoded.n = 0;
    url_decode(&web.decoded, cur.path, false);
    view path = {web.decoded.p, web.decoded.n};
    if (!safe_path(path)) return 0;
    buf name = {0};
    put_view(&name, VIEW(folder));
    if (!name.n || memchr(name.p, 0, name.n)) fail_with("invalid folder", at);
    put_view(&name, path);
    size_t base = name.n;
    static const char *const endings[] = {"", ".html", "/index.html"};
    bool found = false;
    for (int i = 0; i < 3 && !found; i++) {
        bool folder_path = path.p[path.n - 1] == '/';
        if (folder_path && i < 2) continue;
        name.n = base;
        put(&name, endings[i] + folder_path, strlen(endings[i]) - folder_path + 1);
        if (i == 2 && !folder_path) {
            /* Links in the page are relative to the folder, so go there. */
            file_info info;
            if (find_file(name.p, &info)) {
                buf to = {0};
                put_view(&to, cur.path);
                put(&to, "/", 1);
                put_header(LIT("Location"), (view){to.p, to.n}, at);
                free(to.p);
                answer(308, LIT(""), LIT(""));
                found = true;
            }
            break;
        }
        found = send_file(name.p, at);
    }
    free(name.p);
    return found;
}

/* ----- realtime ----- */

/* A client's number is its place and generation, so numbers of clients that
 * left are never used again. */
int64_t qore_web_client(AT) {
    FIRST_THREAD(at);
    (void)at;
    return cur.c ? (int64_t)((uint64_t)cur.c->generation << 32 | cur.c->slot) : -1;
}

static conn *client(int64_t id) {
    uint32_t slot = (uint32_t)id;
    if (id < 0 || slot >= web.slots) return NULL;
    conn *c = web.conns[slot];
    if (!c || c->gone || c->close_after || c->generation != (uint64_t)id >> 32) return NULL;
    if (c == cur.c && cur.event == OPENING) accept_socket();
    return c->kind == SOCKET_OPEN ? c : NULL;
}

int64_t qore_web_send(int64_t to, STR(message), AT) {
    FIRST_THREAD(at);
    (void)at;
    conn *c = client(to);
    if (!c) return 0;
    view v = VIEW(message);
    put_frame(c, valid_utf8(v) ? 1 : 2, v);
    flush_later(c);
    return !c->gone;
}

void qore_web_reply(STR(message), AT) {
    FIRST_THREAD(at);
    if (cur.event != MESSAGE && !(cur.event == OPENING && cur.accept)) {
        fail_with("web::reply answers a WebSocket; answer a request with web::text, web::json or web::html", at);
    }
    qore_web_send(qore_web_client(at), message, message_is_text, at);
}

int64_t qore_web_broadcast(STR(path), STR(message), AT) {
    FIRST_THREAD(at);
    (void)at;
    view wanted = VIEW(path), v = VIEW(message);
    if (cur.event == OPENING) accept_socket();
    unsigned char head[10];
    size_t n = frame_head(head, valid_utf8(v) ? 1 : 2, v.n);
    int64_t count = 0;
    for (conn *c = web.sockets, *next; c; c = next) {
        next = c->next_socket;
        const char *mark = memchr(c->target, '?', c->target_len);
        if (c->close_after || !part_is((view){c->target, mark ? (size_t)(mark - c->target) : c->target_len}, wanted, false)) continue;
        put(&c->out, head, n);
        put_view(&c->out, v);
        flush_later(c);
        count++;
    }
    return count;
}

void qore_web_close(int64_t id, AT) {
    FIRST_THREAD(at);
    (void)at;
    conn *c = client(id);
    if (c) close_socket_with(c, 1000);
}

int64_t qore_web_clients(STR(path), AT) {
    FIRST_THREAD(at);
    (void)at;
    view wanted = VIEW(path);
    int64_t count = 0;
    for (conn *c = web.sockets; c; c = c->next_socket) {
        const char *mark = memchr(c->target, '?', c->target_len);
        count += !c->close_after && part_is((view){c->target, mark ? (size_t)(mark - c->target) : c->target_len}, wanted, false);
    }
    return count;
}
/* Library functions that talk to the system: folders, other programs, HTTP
 * through `curl`, arguments and the keyboard. */
#ifndef _WIN32
#include <dirent.h>
#include <poll.h>
#include <signal.h>
#include <sys/wait.h>
#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif
#endif
#ifdef QORE_THREADS
#ifdef _WIN32
static SRWLOCK os_mutex = SRWLOCK_INIT;
#define os_lock() AcquireSRWLockExclusive(&os_mutex)
#define os_unlock() ReleaseSRWLockExclusive(&os_mutex)
#else
#include <pthread.h>
static pthread_mutex_t os_mutex = PTHREAD_MUTEX_INITIALIZER;
#define os_lock() pthread_mutex_lock(&os_mutex)
#define os_unlock() pthread_mutex_unlock(&os_mutex)
#endif
#else
#define os_lock() (void)0
#define os_unlock() (void)0
#endif

#ifdef _WIN32
#define PATH_IS_WINDOWS 1
#else
#define PATH_IS_WINDOWS 0
#endif

static qore_heap *text_from(buf *b, AT) {
    qore_heap *h = new_text((view){b->p, b->n}, at);
    free(b->p);
    *b = (buf){0};
    return h;
}

/* ----- files and folders ----- */

static bool about_file(view path, file_info *info, AT) {
    if (!path.n) return false; /* No file has an empty name. */
    char *p = path_string(path, at);
    bool found = find_file(p, info);
    free(p);
    return found;
}

int64_t qore_file_size(STR(path), AT) {
    file_info info;
    return about_file(VIEW(path), &info, at) ? (int64_t)info.st_size : -1;
}

int64_t qore_file_changed(STR(path), AT) {
    file_info info;
    if (!about_file(VIEW(path), &info, at)) return -1;
#ifdef __linux__
    return (int64_t)info.st_mtim.tv_sec * 1000 + info.st_mtim.tv_nsec / 1000000;
#else
    return (int64_t)info.st_mtime * 1000;
#endif
}

int64_t qore_file_is_folder(STR(path), AT) {
    file_info info;
    return about_file(VIEW(path), &info, at) && (info.st_mode & S_IFMT) == S_IFDIR;
}

static int by_name(const void *a, const void *b) {
    return strcmp(*(char *const *)a, *(char *const *)b);
}

qore_heap *qore_file_list(STR(path), AT) {
    char *folder = path_string(VIEW(path), at), **names = NULL;
    size_t count = 0, capacity = 0;
#define ADD_NAME(entry)                                             \
    do {                                                            \
        if (count == capacity) {                                    \
            capacity = capacity ? capacity * 2 : 32;                \
            names = must(realloc(names, capacity * sizeof *names)); \
        }                                                           \
        names[count++] = entry;                                     \
    } while (0)
#ifdef _WIN32
    buf pattern = {0};
    put_view(&pattern, (view){folder, strlen(folder)});
    put(&pattern, "/*", 3);
    wchar_t *w = wide(pattern.p);
    free(pattern.p);
    WIN32_FIND_DATAW found;
    HANDLE search = FindFirstFileW(w, &found);
    free(w);
    if (search != INVALID_HANDLE_VALUE) {
        do {
            if (!wcscmp(found.cFileName, L".") || !wcscmp(found.cFileName, L"..")) continue;
            buf name = {0};
            put_wide(&name, found.cFileName);
            put(&name, found.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY ? "/" : "", found.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY ? 2 : 1);
            ADD_NAME(name.p);
        } while (FindNextFileW(search, &found));
        FindClose(search);
    }
#else
    DIR *search = opendir(folder);
    for (struct dirent *found; search && (found = readdir(search));) {
        if (!strcmp(found->d_name, ".") || !strcmp(found->d_name, "..")) continue;
        buf name = {0};
        put(&name, folder, strlen(folder));
        put(&name, "/", 1);
        size_t start = name.n;
        put(&name, found->d_name, strlen(found->d_name) + 1);
        file_info info;
        bool is_folder = find_file(name.p, &info) && (info.st_mode & S_IFMT) == S_IFDIR;
        name.n--;
        put(&name, is_folder ? "/" : "", is_folder ? 2 : 1);
        ADD_NAME(must(strdup(name.p + start)));
        free(name.p);
    }
    if (search) closedir(search);
#endif
#undef ADD_NAME
    free(folder);
    if (count) qsort(names, count, sizeof *names, by_name);
    buf out = {0};
    for (size_t i = 0; i < count; i++) {
        /* A line break in a name would look like two names. */
        if (!strchr(names[i], '\n')) {
            if (out.n) put(&out, "\n", 1);
            put(&out, names[i], strlen(names[i]));
        }
        free(names[i]);
    }
    free(names);
    return text_from(&out, at);
}

static bool make_folder(const char *path) {
#ifdef _WIN32
    wchar_t *w = wide(path);
    bool fine = CreateDirectoryW(w, NULL) != 0;
    free(w);
#else
    bool fine = mkdir(path, 0777) == 0;
#endif
    file_info info;
    return fine || (find_file(path, &info) && (info.st_mode & S_IFMT) == S_IFDIR);
}

int64_t qore_file_make_folder(STR(path), AT) {
    char *p = path_string(VIEW(path), at);
    for (char *c = p + 1; *p && *c; c++) {
        if (*c != '/' && *c != '\\') continue;
#ifndef _WIN32
        if (*c == '\\') continue;
#endif
        char old = *c;
        *c = 0;
        make_folder(p);
        *c = old;
    }
    bool fine = make_folder(p);
    free(p);
    return fine;
}

int64_t qore_file_move(STR(from), STR(to), AT) {
    char *a = path_string(VIEW(from), at), *b = path_string(VIEW(to), at);
    bool fine = move_file(a, b);
    free(a);
    free(b);
    return fine;
}

int64_t qore_file_remove(STR(path), AT) {
    char *p = path_string(VIEW(path), at);
#ifdef _WIN32
    wchar_t *w = wide(p);
    bool fine = DeleteFileW(w) || RemoveDirectoryW(w);
    free(w);
#else
    bool fine = remove(p) == 0;
#endif
    free(p);
    return fine;
}

/* ----- other programs ----- */

typedef struct {
    bool ended;
    int64_t status;
    buf output; /* what was read and not yet asked for */
#ifdef _WIN32
    HANDLE process, job, from, to;
#else
    pid_t pid;
    int from, to; /* -1 once closed */
#endif
} program;

static program **programs;
static size_t program_count;

/* Each line of `list` as a string, with `first` before them and NULL after. */
static char **argument_list(view first, view list) {
    size_t count = 0;
    char **out = must(malloc((list.n + 3) * sizeof *out));
    out[count++] = c_string(first);
    while (list.n) {
        const char *end = memchr(list.p, '\n', list.n);
        view line = {list.p, end ? (size_t)(end - list.p) : list.n};
        list = end ? (view){end + 1, list.n - line.n - 1} : (view){"", 0};
        out[count++] = c_string(line);
    }
    out[count] = NULL;
    return out;
}

static void free_list(char **list) {
    for (char **s = list; *s; s++) free(*s);
    free(list);
}

#ifdef _WIN32
/* The way that programs on Windows take their command line apart. */
static void put_quoted(buf *b, const char *s) {
    if (*s && !strpbrk(s, " \t\n\v\"")) {
        put(b, s, strlen(s));
        return;
    }
    put(b, "\"", 1);
    for (;; s++) {
        size_t slashes = 0;
        while (*s == '\\') s++, slashes++;
        if (!*s || *s == '"') slashes = slashes * 2 + (*s == '"');
        while (slashes--) put(b, "\\", 1);
        if (!*s) break;
        put(b, s, 1);
    }
    put(b, "\"", 1);
}

static bool program_open(program *p, const char *folder, char **args) {
    SECURITY_ATTRIBUTES share = {.nLength = sizeof share, .bInheritHandle = TRUE};
    HANDLE in = NULL, out = NULL;
    if (!CreatePipe(&p->from, &out, &share, 1 << 16)) return false;
    if (!CreatePipe(&in, &p->to, &share, 1 << 16)) {
        CloseHandle(p->from), CloseHandle(out);
        return false;
    }
    SetHandleInformation(p->from, HANDLE_FLAG_INHERIT, 0);
    SetHandleInformation(p->to, HANDLE_FLAG_INHERIT, 0);
    DWORD mode = PIPE_NOWAIT;
    SetNamedPipeHandleState(p->to, &mode, NULL, NULL);
    /* The program gets these two handles and no other. */
    HANDLE given[2] = {in, out};
    SIZE_T size = 0;
    InitializeProcThreadAttributeList(NULL, 1, 0, &size);
    LPPROC_THREAD_ATTRIBUTE_LIST list = must(malloc(size));
    InitializeProcThreadAttributeList(list, 1, 0, &size);
    UpdateProcThreadAttribute(list, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, given, sizeof given, NULL, NULL);
    STARTUPINFOEXW start = {.lpAttributeList = list};
    start.StartupInfo.cb = sizeof start;
    start.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    start.StartupInfo.hStdInput = in;
    start.StartupInfo.hStdOutput = start.StartupInfo.hStdError = out;
    buf line = {0};
    /* A path is relative to the folder, as on other systems. */
    bool relative = strpbrk(args[0], "/\\") && args[0][0] != '/' && args[0][0] != '\\' && (!args[0][0] || args[0][1] != ':');
    if (relative) {
        buf path = {0};
        put(&path, folder, strlen(folder));
        put(&path, "/", 1);
        put(&path, args[0], strlen(args[0]) + 1);
        put_quoted(&line, path.p);
        free(path.p);
    } else {
        put_quoted(&line, args[0]);
    }
    for (char **a = args + 1; *a; a++) put(&line, " ", 1), put_quoted(&line, *a);
    put(&line, "", 1);
    wchar_t *command = wide(line.p), *place = wide(folder);
    free(line.p);
    PROCESS_INFORMATION made;
    DWORD flags = CREATE_NO_WINDOW | CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT;
    bool fine = CreateProcessW(NULL, command, NULL, NULL, TRUE, flags, NULL, *place ? place : NULL, &start.StartupInfo, &made);
    free(command);
    free(place);
    DeleteProcThreadAttributeList(list);
    free(list);
    CloseHandle(in);
    CloseHandle(out);
    if (!fine) {
        CloseHandle(p->from), CloseHandle(p->to);
        return false;
    }
    /* Whatever it starts ends with it, and all of it with this program. */
    p->job = CreateJobObjectW(NULL, NULL);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits = {0};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    SetInformationJobObject(p->job, JobObjectExtendedLimitInformation, &limits, sizeof limits);
    AssignProcessToJobObject(p->job, made.hProcess);
    ResumeThread(made.hThread);
    CloseHandle(made.hThread);
    p->process = made.hProcess;
    return true;
}

static void program_read(program *p) {
    DWORD ready, got;
    while (p->from && PeekNamedPipe(p->from, NULL, 0, NULL, &ready, NULL) && ready) {
        if (!ReadFile(p->from, room(&p->output, ready), ready, &got, NULL) || !got) break;
        p->output.n += got;
    }
}

static void program_close_input(program *p) {
    if (p->to) CloseHandle(p->to);
    p->to = NULL;
}

/* Bytes taken, or -1 if nobody listens. */
static int64_t program_write(program *p, view v) {
    size_t done = 0;
    while (p->to && done < v.n) {
        DWORD part = v.n - done > 4096 ? 4096 : (DWORD)(v.n - done), took = 0;
        if (!WriteFile(p->to, v.p + done, part, &took, NULL)) {
            program_close_input(p);
            return -1;
        }
        if (!took) break;
        done += took;
    }
    return p->to ? (int64_t)done : -1;
}

static void program_look(program *p, int wait) {
    program_read(p);
    if (p->ended) return;
    if (WaitForSingleObject(p->process, wait ? 5 : 0) != WAIT_OBJECT_0) return;
    DWORD code = 0;
    GetExitCodeProcess(p->process, &code);
    program_read(p);
    p->ended = true;
    p->status = (int32_t)code;
    program_close_input(p);
    CloseHandle(p->from), CloseHandle(p->process), CloseHandle(p->job);
    p->from = NULL;
}

static void program_stop(program *p) {
    if (!p->ended) TerminateJobObject(p->job, (UINT)-1);
}

static void rest(int ms) { Sleep((DWORD)ms); }
#else
extern char **environ;

static bool program_open(program *p, const char *folder, char **args) {
    int in[2], out[2], report[2];
    if (pipe(in)) return false;
    if (pipe(out)) {
        close(in[0]), close(in[1]);
        return false;
    }
    if (pipe(report)) {
        close(in[0]), close(in[1]), close(out[0]), close(out[1]);
        return false;
    }
    fcntl(report[1], F_SETFD, FD_CLOEXEC);
    fflush(stdout);
    long limit = sysconf(_SC_OPEN_MAX);
    if (limit < 0 || limit > 65536) limit = 65536;
    pid_t parent = getpid(), pid = fork();
    if (pid == 0) {
        /* Only calls that are safe between fork and exec. */
        setpgid(0, 0);
#ifdef __linux__
        prctl(PR_SET_PDEATHSIG, SIGKILL);
        if (getppid() != parent) _exit(127);
#endif
        (void)parent;
        dup2(in[0], 0), dup2(out[1], 1), dup2(out[1], 2);
        for (int fd = 3; fd < limit; fd++) {
            if (fd != report[1]) close(fd);
        }
        signal(SIGPIPE, SIG_DFL), signal(SIGINT, SIG_DFL), signal(SIGTERM, SIG_DFL);
        sigset_t none;
        sigemptyset(&none);
        sigprocmask(SIG_SETMASK, &none, NULL);
        if (!*folder || chdir(folder) == 0) execvp(args[0], args);
        char bad = 1;
        if (write(report[1], &bad, 1) < 0) _exit(126);
        _exit(127);
    }
    close(in[0]), close(out[1]), close(report[1]);
    char bad;
    ssize_t failed = pid < 0 ? 1 : 0;
    while (pid > 0 && (failed = read(report[0], &bad, 1)) < 0 && errno == EINTR) continue;
    close(report[0]);
    if (failed) {
        if (pid > 0) waitpid(pid, NULL, 0);
        close(in[1]), close(out[0]);
        return false;
    }
    setpgid(pid, pid);
    fcntl(in[1], F_SETFL, O_NONBLOCK), fcntl(out[0], F_SETFL, O_NONBLOCK);
    fcntl(in[1], F_SETFD, FD_CLOEXEC), fcntl(out[0], F_SETFD, FD_CLOEXEC);
    p->pid = pid, p->to = in[1], p->from = out[0];
    return true;
}

static void program_read(program *p) {
    while (p->from >= 0) {
        ssize_t got = read(p->from, room(&p->output, 65536), 65536);
        if (got > 0) {
            p->output.n += (size_t)got;
        } else if (got == 0 || (errno != EAGAIN && errno != EINTR)) {
            close(p->from);
            p->from = -1;
        } else if (errno == EAGAIN) {
            break;
        }
    }
}

static void program_close_input(program *p) {
    if (p->to >= 0) close(p->to);
    p->to = -1;
}

/* Bytes taken, or -1 if nobody listens. */
static int64_t program_write(program *p, view v) {
    if (p->to < 0) return -1;
    /* Writing to a program that is gone must not end this one. */
    sigset_t pipe_signal, before, waiting;
    sigemptyset(&pipe_signal), sigaddset(&pipe_signal, SIGPIPE);
    sigpending(&waiting);
    bool was = sigismember(&waiting, SIGPIPE);
    sigprocmask(SIG_BLOCK, &pipe_signal, &before);
    size_t done = 0;
    while (done < v.n) {
        ssize_t took = write(p->to, v.p + done, v.n - done);
        if (took > 0) {
            done += (size_t)took;
        } else if (errno == EPIPE) {
            program_close_input(p);
            sigpending(&waiting);
            int got;
            if (!was && sigismember(&waiting, SIGPIPE)) sigwait(&pipe_signal, &got);
            break;
        } else if (errno != EINTR) {
            break;
        }
    }
    sigprocmask(SIG_SETMASK, &before, NULL);
    return p->to >= 0 ? (int64_t)done : -1;
}

static void program_look(program *p, int wait) {
    if (wait && !p->ended) {
        struct pollfd ready = {.fd = p->from, .events = POLLIN};
        poll(&ready, 1, 5);
    }
    program_read(p);
    if (p->ended) return;
    int status;
    pid_t gone = waitpid(p->pid, &status, WNOHANG);
    if (gone == 0 || (gone < 0 && errno == EINTR)) return;
    program_read(p);
    p->ended = true;
    p->status = gone > 0 && WIFEXITED(status) ? WEXITSTATUS(status) : -1;
    program_close_input(p);
    if (p->from >= 0) close(p->from);
    p->from = -1;
    kill(-p->pid, SIGKILL); /* what it left running */
}

static void program_stop(program *p) {
    if (!p->ended) kill(-p->pid, SIGKILL);
}

static void rest(int ms) {
    struct timespec t = {ms / 1000, ms % 1000 * 1000000L};
    while (nanosleep(&t, &t) != 0 && errno == EINTR) continue;
}
#endif

/* Run to the end. False if it could not start. */
static bool run_program(const char *folder, char **args, view input, buf *output, int64_t *status) {
    program p = {0};
    os_lock(); /* no other program may inherit these pipes */
    bool fine = program_open(&p, folder, args);
    os_unlock();
    if (!fine) return false;
    while (!p.ended) {
        if (input.n) {
            int64_t took = program_write(&p, input);
            input = took < 0 ? (view){"", 0} : (view){input.p + took, input.n - (size_t)took};
        }
        if (!input.n) program_close_input(&p);
        program_look(&p, 1);
    }
    *output = p.output;
    *status = p.status;
    return true;
}

QORE_LOCAL int64_t run_status = -1;

static char *folder_string(view folder, AT) {
    if (folder.n && memchr(folder.p, 0, folder.n)) fail_with("invalid folder path", at);
    return c_string(folder);
}

static char **checked_arguments(view name, view arguments, AT) {
    if (!name.n || memchr(name.p, 0, name.n) || (arguments.n && memchr(arguments.p, 0, arguments.n)))
        fail_with("a program and its arguments need text without zero bytes", at);
    return argument_list(name, arguments);
}

qore_heap *qore_process_run(STR(folder), STR(name), STR(arguments), STR(input), AT) {
    char *place = folder_string(VIEW(folder), at), **args = checked_arguments(VIEW(name), VIEW(arguments), at);
    buf output = {0};
    if (!run_program(place, args, VIEW(input), &output, &run_status)) run_status = -1;
    free(place);
    free_list(args);
    return text_from(&output, at);
}

int64_t qore_process_result(AT) {
    (void)at;
    return run_status;
}

static void stop_programs(void) {
    for (size_t i = 0; i < program_count; i++) program_stop(programs[i]);
}

int64_t qore_process_start(STR(folder), STR(name), STR(arguments), AT) {
    char *place = folder_string(VIEW(folder), at), **args = checked_arguments(VIEW(name), VIEW(arguments), at);
    program *p = must(calloc(1, sizeof *p));
    os_lock();
    int64_t id = 0;
    if (program_open(p, place, args)) {
        if (!programs) atexit(stop_programs);
        programs = must(realloc(programs, (program_count + 1) * sizeof *programs));
        programs[program_count++] = p;
        id = (int64_t)program_count;
    } else {
        free(p);
    }
    os_unlock();
    free(place);
    free_list(args);
    return id;
}

/* With the lock, which the caller gives back. */
static program *find_program(int64_t id, AT) {
    os_lock();
    if (id < 1 || (uint64_t)id > program_count) {
        os_unlock();
        fail_with("there is no program with this number", at);
    }
    return programs[id - 1];
}

qore_heap *qore_process_output(int64_t id, AT) {
    program *p = find_program(id, at);
    program_look(p, 0);
    buf output = p->output;
    p->output = (buf){0};
    os_unlock();
    return text_from(&output, at);
}

int64_t qore_process_write(int64_t id, STR(input), AT) {
    view v = VIEW(input);
    for (;;) {
        program *p = find_program(id, at);
        program_look(p, 0);
        int64_t took = program_write(p, v);
        os_unlock();
        if (took < 0) return 0;
        v.p += took, v.n -= (size_t)took;
        if (!v.n) return 1;
        rest(2);
    }
}

int64_t qore_process_running(int64_t id, AT) {
    program *p = find_program(id, at);
    program_look(p, 0);
    bool ended = p->ended;
    os_unlock();
    return !ended;
}

int64_t qore_process_status(int64_t id, AT) {
    for (int ms = 1;; ms = ms < 20 ? ms * 2 : 20) {
        program *p = find_program(id, at);
        program_look(p, 0);
        bool ended = p->ended;
        int64_t status = p->status;
        os_unlock();
        if (ended) return status;
        rest(ms);
    }
}

void qore_process_stop(int64_t id, AT) {
    program_stop(find_program(id, at));
    os_unlock();
}

int64_t qore_process_open(STR(what), AT) {
    char *name = path_string(VIEW(what), at);
#ifdef _WIN32
    wchar_t *w = wide(name);
    bool fine = (INT_PTR)ShellExecuteW(NULL, L"open", w, NULL, NULL, SW_SHOWNORMAL) > 32;
    free(w);
#else
    /* Not an option, whatever it looks like. */
    bool fine = name[0] != '-';
    if (fine) {
#ifdef __APPLE__
        char *args[] = {"open", name, NULL};
#else
        char *args[] = {"xdg-open", name, NULL};
#endif
        buf output = {0};
        int64_t status = -1;
        fine = run_program("", args, LIT(""), &output, &status) && status == 0;
        free(output.p);
    }
#endif
    free(name);
    return fine;
}

/* ----- HTTP ----- */

QORE_LOCAL int64_t http_status;
QORE_LOCAL buf http_problem;

static void put_text(buf *b, const char *s) { put(b, s, strlen(s)); }

/* A value in a file for `curl --config`. */
static void put_option(buf *b, const char *name, view v) {
    put_text(b, name);
    put_text(b, " = \"");
    for (size_t i = 0; i < v.n; i++) {
        char c = v.p[i];
        if (c == '\n') put(b, "\\n", 2);
        else if (c == '\r') put(b, "\\r", 2);
        else if (c == '"' || c == '\\') put(b, "\\", 1), put(b, &c, 1);
        else put(b, &c, 1);
    }
    put_text(b, "\"\n");
}

static bool word_is(view v, const char *word) {
    for (size_t i = 0; i < v.n; i++) {
        char c = v.p[i];
        if (!word[i] || (c >= 'A' && c <= 'Z' ? c + 32 : c) != word[i]) return false;
    }
    return !word[v.n];
}

/* `curl` keeps up with certificates, proxies and new protocols, and every
 * system updates it. The request goes to its input, because other users of the
 * computer can see the arguments of a program. */
qore_heap *qore_http_send(STR(method), STR(url), STR(headers), STR(body), AT) {
    view way = VIEW(method), address = VIEW(url), lines = VIEW(headers), content = VIEW(body);
    http_status = 0;
    http_problem.n = 0;
    for (size_t i = 0; i < way.n; i++) {
        if (way.p[i] < 'A' || way.p[i] > 'Z') fail_with("an HTTP method is a word such as GET", at);
    }
    if (!way.n) fail_with("an HTTP method is a word such as GET", at);
    if (address.n < 8 || (memcmp(address.p, "http://", 7) && memcmp(address.p, "https://", 8))) {
        put_text(&http_problem, "the address must start with http:// or https://");
        return new_text(LIT(""), at);
    }
    if (memchr(address.p, 0, address.n) || (lines.n && memchr(lines.p, 0, lines.n)) || (content.n && memchr(content.p, 0, content.n))) {
        put_text(&http_problem, "a request cannot have zero bytes");
        return new_text(LIT(""), at);
    }
    buf config = {0};
    put_text(&config,
             "silent\nshow-error\nlocation\ngloboff\nmax-redirs = 10\nproto = \"=http,https\"\nproto-redir = \"=http,https\"\n"
             "connect-timeout = 20\nmax-time = 600\nwrite-out = \"\\n%{http_code}\"\nheader = \"Expect:\"\n");
    put_option(&config, "url", address);
    bool typed = false, named = false;
    while (lines.n) {
        const char *end = memchr(lines.p, '\n', lines.n);
        view line = {lines.p, end ? (size_t)(end - lines.p) : lines.n};
        lines = end ? (view){end + 1, lines.n - line.n - 1} : (view){"", 0};
        while (line.n && (line.p[line.n - 1] == '\r' || line.p[line.n - 1] == ' ')) line.n--;
        const char *colon = line.n ? memchr(line.p, ':', line.n) : NULL;
        if (!colon) continue; /* also keeps `@file` from meaning a file */
        view name = {line.p, (size_t)(colon - line.p)};
        typed |= word_is(name, "content-type");
        named |= word_is(name, "user-agent");
        if (name.n && line.p[0] != '@') put_option(&config, "header", line);
    }
    if (!named) put_text(&config, "user-agent = \"qore\"\n");
    bool post = word_is(way, "post");
    if (word_is(way, "head")) {
        put_text(&config, "head\n");
    } else {
        if (content.n || post) {
            put_option(&config, "data-raw", content);
            bool json = content.n && (content.p[0] == '{' || content.p[0] == '[');
            if (!typed) put_text(&config, json ? "header = \"Content-Type: application/json\"\n" : "header = \"Content-Type: text/plain; charset=utf-8\"\n");
        }
        if (!(post || (word_is(way, "get") && !content.n))) put_option(&config, "request", way);
    }
#ifdef _WIN32
    /* The one of the system, and never one that lies in the current folder. */
    wchar_t system[MAX_PATH + 16];
    UINT length = GetSystemDirectoryW(system, MAX_PATH);
    wcscpy(system + length, L"\\curl.exe");
    buf path = {0};
    put_wide(&path, system);
    put(&path, "", 1);
    char *args[] = {path.p, "-q", "--config", "-", NULL};
#else
    char *args[] = {"curl", "-q", "--config", "-", NULL};
#endif
    buf output = {0};
    int64_t status = 0;
    bool started = run_program("", args, (view){config.p, config.n}, &output, &status);
#ifdef _WIN32
    free(path.p);
#endif
    free(config.p);
    if (!started) {
        put_text(&http_problem, "`curl` is not installed");
        return new_text(LIT(""), at);
    }
    /* The status is on a line of its own at the end. */
    size_t end = output.n;
    while (end && output.p[end - 1] != '\n') end--;
    if (status != 0 || !end) {
        size_t from = output.n;
        while (from && !(output.n - from >= 6 && !memcmp(output.p + from, "curl: ", 6))) from--;
        size_t stop = from;
        while (stop < output.n && output.p[stop] != '\n' && output.p[stop] != '\r') stop++;
        put(&http_problem, output.p + from, stop - from);
        if (!http_problem.n) put_text(&http_problem, "`curl` failed");
        free(output.p);
        return new_text(LIT(""), at);
    }
    for (size_t i = end; i < output.n; i++) http_status = http_status * 10 + (output.p[i] - '0');
    output.n = end - 1;
    return text_from(&output, at);
}

qore_heap *qore_http_get(STR(url), AT) {
    static const qore_str method = {3, "GET"}, none = {0, ""};
    return qore_http_send(&method, 0, url, url_is_text, &none, 0, &none, 0, at);
}

qore_heap *qore_http_post(STR(url), STR(body), AT) {
    static const qore_str method = {4, "POST"}, none = {0, ""};
    return qore_http_send(&method, 0, url, url_is_text, &none, 0, body, body_is_text, at);
}

int64_t qore_http_status(AT) {
    (void)at;
    return http_status;
}

qore_heap *qore_http_error(AT) {
    return new_text((view){http_problem.p, http_problem.n}, at);
}

/* ----- the program itself ----- */

#ifdef _WIN32
/* The arguments as UTF-8, read once. */
static char **wide_arguments(int *count) {
    static char **list;
    static int n;
    os_lock();
    if (!list) {
        /* Backslashes before a quote, and quotes, as `put_quoted` writes them. */
        const wchar_t *c = GetCommandLineW();
        list = must(malloc((wcslen(c) + 2) * sizeof *list));
        while (*c) {
            while (*c == ' ' || *c == '\t') c++;
            if (!*c) break;
            wchar_t *word = must(malloc((wcslen(c) + 1) * sizeof *word));
            size_t size = 0;
            for (bool quoted = false; *c && (quoted || (*c != ' ' && *c != '\t'));) {
                size_t slashes = 0;
                while (*c == '\\') c++, slashes++;
                size_t keep = *c == '"' && n ? slashes / 2 : slashes;
                while (keep--) word[size++] = '\\';
                if (*c == '"') {
                    if (n && slashes % 2) word[size++] = '"';
                    else quoted = !quoted;
                    c++;
                } else if (*c && !slashes) {
                    word[size++] = *c++;
                }
            }
            word[size] = 0;
            buf plain = {0};
            put_wide(&plain, word);
            put(&plain, "", 1);
            free(word);
            list[n++] = plain.p;
        }
    }
    os_unlock();
    *count = n;
    return list;
}
#else
static char **wide_arguments(int *count) {
    *count = arg_count;
    return arg_values;
}
#endif

void qore_env_set(STR(name), STR(value), AT) {
    view n = VIEW(name), v = VIEW(value);
    if (!n.n || memchr(n.p, 0, n.n) || memchr(n.p, '=', n.n) || (v.n && memchr(v.p, 0, v.n))) fail_with("invalid environment variable", at);
    char *a = c_string(n), *b = c_string(v);
#ifdef _WIN32
    wchar_t *x = wide(a), *y = wide(b);
    _wputenv_s(x, y);
    SetEnvironmentVariableW(x, y);
    free(x);
    free(y);
#else
    setenv(a, b, 1);
#endif
    free(a);
    free(b);
}

int64_t qore_env_args(AT) {
    (void)at;
    int count;
    wide_arguments(&count);
    return count > 0 ? count - 1 : 0;
}

qore_heap *qore_env_arg(int64_t index, AT) {
    int count;
    char **list = wide_arguments(&count);
    if (index < 0 || index >= count - 1) return new_text(LIT(""), at);
    return new_text((view){list[index + 1], strlen(list[index + 1])}, at);
}

qore_heap *qore_env_program(AT) {
    buf path = {0};
#ifdef _WIN32
    wchar_t name[4096];
    if (GetModuleFileNameW(NULL, name, 4096)) put_wide(&path, name);
#elif defined(__APPLE__)
    uint32_t size = 4096;
    char name[4096], full[4096];
    if (_NSGetExecutablePath(name, &size) == 0 && realpath(name, full)) put_text(&path, full);
#else
    char name[4096];
    ssize_t n = readlink("/proc/self/exe", name, sizeof name);
    if (n > 0) put(&path, name, (size_t)n);
#endif
    for (size_t i = 0; i < path.n; i++) {
        if (PATH_IS_WINDOWS && path.p[i] == '\\') path.p[i] = '/';
    }
    return text_from(&path, at);
}

qore_heap *qore_env_folder(AT) {
    buf path = {0};
#ifdef _WIN32
    wchar_t name[4096];
    if (GetCurrentDirectoryW(4096, name)) put_wide(&path, name);
#else
    char name[4096];
    if (getcwd(name, sizeof name)) put_text(&path, name);
#endif
    for (size_t i = 0; i < path.n; i++) {
        if (PATH_IS_WINDOWS && path.p[i] == '\\') path.p[i] = '/';
    }
    return text_from(&path, at);
}

qore_heap *qore_env_os(AT) {
#ifdef _WIN32
    return new_text(LIT("windows"), at);
#elif defined(__APPLE__)
    return new_text(LIT("macos"), at);
#else
    return new_text(LIT("linux"), at);
#endif
}

qore_heap *qore_input_line(AT) {
    line_flush();
    fflush(stdout);
    buf line_read = {0};
    int c;
    while ((c = getchar()) != EOF && c != '\n') {
        *room(&line_read, 1) = (char)c;
        line_read.n++;
    }
    if (line_read.n && line_read.p[line_read.n - 1] == '\r') line_read.n--;
    return text_from(&line_read, at);
}

int64_t qore_input_ended(AT) {
    (void)at;
    line_flush();
    fflush(stdout);
    int c = getchar();
    if (c != EOF) ungetc(c, stdin);
    return c == EOF;
}

void qore_time_sleep(int64_t ms, AT) {
    if (ms < 0) fail_with("time::sleep needs a positive time", at);
    line_flush();
    fflush(stdout);
    while (ms > 0) {
        int part = ms > 1000000 ? 1000000 : (int)ms;
        rest(part);
        ms -= part;
    }
}

typedef long long word;
typedef unsigned long long uword;
_Static_assert(sizeof(word) == 8 && sizeof(double) == 8, "words are 8 bytes");

#define UNLIKELY(x) __builtin_expect(!!(x), 0)
#define LIKELY(x) __builtin_expect(!!(x), 1)
/* Keep the compiler from using what it knows about a variable. */
#define HIDE(x) __asm__("" : "+r"(x))
#ifdef __clang__
#define PICK(c, a, b) (__builtin_unpredictable(c) ? (a) : (b))
#else
#define PICK(c, a, b) ((c) ? (a) : (b))
#endif
#define CHECK(bad, code, site) \
    do { if (UNLIKELY(bad)) { qore_trap((code), (site)); __builtin_unreachable(); } } while (0)
/* GCC makes worse loops when it knows more about indexes. */
#ifdef __clang__
#define KNOWN(x) __builtin_assume(x)
#else
#define KNOWN(x) ((void)0)
#endif
#define PTR(v) ((word *)(intptr_t)(v))
#define STR(v) ((const qore_str *)(intptr_t)(v))
#define VAL(p) ((word)(intptr_t)(p))

static inline double as_float(uword bits) { double v; memcpy(&v, &bits, 8); return v; }
static inline word as_word(double v) { word bits; memcpy(&bits, &v, 8); return bits; }

static inline void fill(word *dst, word value, word count) {
    for (word i = 0; i < count; i++) dst[i] = value;
}

/* As qore_text_append, but always copied into the program. */
QORE_INLINE void append_str(qore_heap *h, const qore_str *s, const qore_str *at) {
    append_chars(h, s->data, (size_t)s->len, at);
}

static inline word divide(word a, word b, const qore_str *at) {
    CHECK(b == 0, 1, at);
#if defined(__x86_64__) && !defined(__clang__)
    /* 64-bit division is slow; clang makes this test by itself. */
    if (!__builtin_constant_p(b) && (((uword)a | (uword)b) >> 32) == 0) return (uint32_t)a / (uint32_t)b;
#endif
    CHECK(b == -1 && a == INT64_MIN, 0, at);
    return a / b;
}

static inline word remainder_of(word a, word b, const qore_str *at) {
    CHECK(b == 0, 1, at);
#if defined(__x86_64__) && !defined(__clang__)
    if (!__builtin_constant_p(b) && (((uword)a | (uword)b) >> 32) == 0) return (uint32_t)a % (uint32_t)b;
#endif
    CHECK(b == -1 && a == INT64_MIN, 0, at);
    return a % b;
}

/* a % mask for mask = 2^k - 1 and k >= 31, as in the Cranelift backend. */
static inline word mersenne(word a, uword mask, int shift) {
    uword m = a < 0 ? 0 - (uword)a : (uword)a;
    m = (m & mask) + (m >> shift);
    m = (m & mask) + (m >> shift);
    m = m >= mask ? m - mask : m;
    return (word)(a < 0 ? 0 - m : m);
}

static inline word to_int(double v, const qore_str *at) {
    CHECK(!(v >= -9223372036854775808.0 && v < 9223372036854775808.0), 3, at);
    return (word)v;
}

static inline word *element(unsigned char *data, word index, word words) {
    return (word *)data + index * words;
}

static inline void check_index(size_t len, word index, const qore_str *at) {
    CHECK((uword)index >= len, 5, at);
    /* The runtime refuses larger lists. Saying so proves that arithmetic on an
       index that passed this check does not overflow. */
    KNOWN((uword)index < QORE_OBJECT_LIMIT);
}

static inline word list_len(size_t len) {
    KNOWN(len <= QORE_OBJECT_LIMIT);
    return (word)len;
}

/* Index for the new last element. */
static inline word push_index(qore_heap *h, const qore_str *at) {
    if (UNLIKELY(h->len == h->cap)) qore_vec_grow(h, at);
    return (word)h->len;
}

/* The same for a list whose header is a local variable. Only a copy of the
   header leaves the function, so the original can stay in registers, and the
   length is known not to change. */
QORE_INLINE word push_index_local(qore_heap *h, const qore_str *at) {
    if (UNLIKELY(h->len == h->cap)) {
        qore_heap copy = *h;
        qore_vec_grow(&copy, at);
        h->cap = copy.cap;
        h->data = copy.data;
    }
    return (word)h->len;
}

QORE_INLINE void reserve_local(qore_heap *h, word count, const qore_str *at) {
    qore_heap copy = *h;
    qore_heap_reserve(&copy, count, at);
    h->cap = copy.cap;
    h->data = copy.data;
}

/* A width of zero marks a local header without a list. */
QORE_INLINE void drop_local(qore_heap *h) {
    if (!h->width) return;
    heap_bytes -= (word)(sizeof *h + h->cap * h->width);
    storage_free(h->data, h->cap * h->width);
}

static inline word pop_index(qore_heap *h, const qore_str *at) {
    CHECK(h->len == 0, 6, at);
    return (word)--h->len;
}
static const qore_str str0 = {14, "main\056qore\07211\0728"};
static const qore_str str1 = {15, "main\056qore\07211\07227"};
static const qore_str str2 = {15, "main\056qore\07213\07217"};
static const qore_str str3 = {15, "main\056qore\07214\07221"};
static const qore_str str4 = {15, "main\056qore\07214\07232"};
static const qore_str str5 = {15, "main\056qore\07214\07245"};
static const qore_str str6 = {15, "main\056qore\07214\07256"};
static const qore_str str7 = {15, "main\056qore\07214\07269"};
static const qore_str str8 = {15, "main\056qore\07214\07280"};
static const qore_str str9 = {15, "main\056qore\07214\07293"};
static const qore_str str10 = {16, "main\056qore\07214\072104"};
static const qore_str str11 = {15, "main\056qore\07215\07212"};
static const qore_str str12 = {15, "main\056qore\07223\07211"};
static const qore_str str13 = {15, "main\056qore\07223\07221"};
static const qore_str str14 = {15, "main\056qore\07223\07243"};
static const qore_str str15 = {15, "main\056qore\07223\07270"};
static const qore_str str16 = {16, "main\056qore\07223\072101"};
static const qore_str str17 = {15, "main\056qore\07229\07213"};
static const qore_str str18 = {6, "title "};
static const qore_str str19 = {15, "main\056qore\07229\07221"};
static const qore_str str20 = {14, "main\056qore\07229\0725"};
static const qore_str str21 = {15, "main\056qore\07230\07213"};
static const qore_str str22 = {8, "updated "};
static const qore_str str23 = {15, "main\056qore\07230\07223"};
static const qore_str str24 = {14, "main\056qore\07230\0725"};
static const qore_str str25 = {15, "main\056qore\07231\07213"};
static const qore_str str26 = {5, "text "};
static const qore_str str27 = {15, "main\056qore\07231\07220"};
static const qore_str str28 = {14, "main\056qore\07231\0725"};
static const qore_str str29 = {15, "main\056qore\07232\07213"};
static const qore_str str30 = {4, "low "};
static const qore_str str31 = {15, "main\056qore\07232\07219"};
static const qore_str str32 = {15, "main\056qore\07232\07225"};
static const qore_str str33 = {14, "main\056qore\07232\0725"};
static const qore_str str34 = {5, "title"};
static const qore_str str35 = {7, "updated"};
static const qore_str str36 = {4, "text"};
static const qore_str str37 = {3, "low"};
static const qore_str str38 = {15, "main\056qore\07236\07255"};
static const qore_str str39 = {15, "main\056qore\07236\07217"};
static const qore_str str40 = {15, "main\056qore\07236\07266"};
static const qore_str str41 = {0, ""};
static const qore_str str42 = {15, "main\056qore\07236\07268"};
static const qore_str str43 = {1, " "};
static const qore_str str44 = {15, "main\056qore\07236\07275"};
static const qore_str str45 = {15, "main\056qore\07241\07215"};
static const qore_str str46 = {14, "main\056qore\07242\0728"};
static const qore_str str47 = {15, "main\056qore\07242\07236"};
static const qore_str str48 = {15, "main\056qore\07242\07269"};
static const qore_str str49 = {15, "main\056qore\07246\07211"};
static const qore_str str50 = {15, "main\056qore\07246\07246"};
static const qore_str str51 = {15, "main\056qore\07246\07238"};
static const qore_str str52 = {15, "main\056qore\07246\07227"};
static const qore_str str53 = {15, "main\056qore\07251\07217"};
static const qore_str str54 = {1, "\012"};
static const qore_str str55 = {15, "main\056qore\07252\07217"};
static const qore_str str56 = {15, "main\056qore\07253\07220"};
static const qore_str str57 = {5, "\056chat"};
static const qore_str str58 = {15, "main\056qore\07254\07213"};
static const qore_str str59 = {15, "main\056qore\07254\07212"};
static const qore_str str60 = {15, "main\056qore\07255\07232"};
static const qore_str str61 = {15, "main\056qore\07255\07234"};
static const qore_str str62 = {1, "\057"};
static const qore_str str63 = {15, "main\056qore\07255\07243"};
static const qore_str str64 = {15, "main\056qore\07255\07221"};
static const qore_str str65 = {15, "main\056qore\07257\07213"};
static const qore_str str66 = {15, "main\056qore\07257\07212"};
static const qore_str str67 = {15, "main\056qore\07258\07232"};
static const qore_str str68 = {15, "main\056qore\07258\07218"};
static const qore_str str69 = {15, "main\056qore\07259\07224"};
static const qore_str str70 = {15, "main\056qore\07259\07250"};
static const qore_str str71 = {15, "main\056qore\07259\07278"};
static const qore_str str72 = {14, "main\056qore\07264\0725"};
static const qore_str str73 = {15, "main\056qore\07269\07215"};
static const qore_str str74 = {15, "main\056qore\07270\07218"};
static const qore_str str75 = {15, "main\056qore\07271\07229"};
static const qore_str str76 = {14, "main\056qore\07272\0728"};
static const qore_str str77 = {15, "main\056qore\07273\07221"};
static const qore_str str78 = {15, "main\056qore\07274\07222"};
static const qore_str str79 = {15, "main\056qore\07275\07216"};
static const qore_str str80 = {15, "main\056qore\07276\07235"};
static const qore_str str81 = {15, "main\056qore\07276\07241"};
static const qore_str str82 = {15, "main\056qore\07276\07227"};
static const qore_str str83 = {15, "main\056qore\07277\07233"};
static const qore_str str84 = {15, "main\056qore\07277\07241"};
static const qore_str str85 = {15, "main\056qore\07277\07225"};
static const qore_str str86 = {15, "main\056qore\07279\07225"};
static const qore_str str87 = {15, "main\056qore\07280\07216"};
static const qore_str str88 = {15, "main\056qore\07280\07238"};
static const qore_str str89 = {15, "main\056qore\07281\07216"};
static const qore_str str90 = {15, "main\056qore\07281\07250"};
static const qore_str str91 = {15, "main\056qore\07283\07225"};
static const qore_str str92 = {15, "main\056qore\07284\07228"};
static const qore_str str93 = {15, "main\056qore\07285\07220"};
static const qore_str str94 = {15, "main\056qore\07286\07228"};
static const qore_str str95 = {15, "main\056qore\07287\07229"};
static const qore_str str96 = {15, "main\056qore\07288\07220"};
static const qore_str str97 = {15, "main\056qore\07288\07232"};
static const qore_str str98 = {15, "main\056qore\07292\07220"};
static const qore_str str99 = {15, "main\056qore\07293\07237"};
static const qore_str str100 = {15, "main\056qore\07295\07229"};
static const qore_str str101 = {15, "main\056qore\07295\07226"};
static const qore_str str102 = {15, "main\056qore\07297\07222"};
static const qore_str str103 = {16, "main\056qore\072100\07221"};
static const qore_str str104 = {1, "\133"};
static const qore_str str105 = {16, "main\056qore\072102\07211"};
static const qore_str str106 = {16, "main\056qore\072102\07228"};
static const qore_str str107 = {16, "main\056qore\072105\07213"};
static const qore_str str108 = {16, "main\056qore\072105\07216"};
static const qore_str str109 = {16, "main\056qore\072106\07216"};
static const qore_str str110 = {16, "main\056qore\072106\07228"};
static const qore_str str111 = {16, "main\056qore\072106\07245"};
static const qore_str str112 = {16, "main\056qore\072108\07225"};
static const qore_str str113 = {15, "main\056qore\072109\0729"};
static const qore_str str114 = {16, "main\056qore\072111\07231"};
static const qore_str str115 = {16, "main\056qore\072111\07238"};
static const qore_str str116 = {16, "main\056qore\072111\07223"};
static const qore_str str117 = {16, "main\056qore\072112\07223"};
static const qore_str str118 = {16, "main\056qore\072113\07212"};
static const qore_str str119 = {16, "main\056qore\072114\07251"};
static const qore_str str120 = {16, "main\056qore\072114\07268"};
static const qore_str str121 = {16, "main\056qore\072115\07223"};
static const qore_str str122 = {16, "main\056qore\072116\07249"};
static const qore_str str123 = {16, "main\056qore\072117\07223"};
static const qore_str str124 = {16, "main\056qore\072119\07212"};
static const qore_str str125 = {16, "main\056qore\072119\07224"};
static const qore_str str126 = {1, "\054"};
static const qore_str str127 = {16, "main\056qore\072120\07250"};
static const qore_str str128 = {16, "main\056qore\072120\07258"};
static const qore_str str129 = {16, "main\056qore\072120\07242"};
static const qore_str str130 = {16, "main\056qore\072120\07282"};
static const qore_str str131 = {16, "main\056qore\072120\07292"};
static const qore_str str132 = {16, "main\056qore\072120\07274"};
static const qore_str str133 = {16, "main\056qore\072120\07220"};
static const qore_str str134 = {6, "\173\042id\042\072"};
static const qore_str str135 = {16, "main\056qore\072120\07231"};
static const qore_str str136 = {9, "\054\042title\042\072"};
static const qore_str str137 = {11, "\054\042updated\042\072"};
static const qore_str str138 = {11, "\054\042snippet\042\072"};
static const qore_str str139 = {17, "main\056qore\072120\072108"};
static const qore_str str140 = {1, "\175"};
static const qore_str str141 = {16, "main\056qore\072121\07218"};
static const qore_str str142 = {15, "main\056qore\072123\0725"};
static const qore_str str143 = {1, "\135"};
static const qore_str str144 = {16, "main\056qore\072128\07221"};
static const qore_str str145 = {16, "main\056qore\072129\07217"};
static const qore_str str146 = {16, "main\056qore\072130\07218"};
static const qore_str str147 = {16, "main\056qore\072131\07212"};
static const qore_str str148 = {16, "main\056qore\072132\07212"};
static const qore_str str149 = {16, "main\056qore\072132\07228"};
static const qore_str str150 = {16, "main\056qore\072133\07250"};
static const qore_str str151 = {16, "main\056qore\072133\07258"};
static const qore_str str152 = {16, "main\056qore\072133\07242"};
static const qore_str str153 = {16, "main\056qore\072133\07282"};
static const qore_str str154 = {16, "main\056qore\072133\07292"};
static const qore_str str155 = {16, "main\056qore\072133\07274"};
static const qore_str str156 = {16, "main\056qore\072133\07220"};
static const qore_str str157 = {16, "main\056qore\072133\07231"};
static const qore_str str158 = {15, "main\056qore\072135\0725"};
static const qore_str str159 = {16, "main\056qore\072140\07216"};
static const qore_str str160 = {16, "main\056qore\072141\07224"};
static const qore_str str161 = {16, "main\056qore\072142\07212"};
static const qore_str str162 = {16, "main\056qore\072142\07211"};
static const qore_str str163 = {16, "main\056qore\072143\07220"};
static const qore_str str164 = {16, "main\056qore\072144\07213"};
static const qore_str str165 = {16, "main\056qore\072144\07212"};
static const qore_str str166 = {1, "n"};
static const qore_str str167 = {16, "main\056qore\072145\07217"};
static const qore_str str168 = {2, "op"};
static const qore_str str169 = {16, "main\056qore\072146\07218"};
static const qore_str str170 = {2, "id"};
static const qore_str str171 = {16, "main\056qore\072147\07218"};
static const qore_str str172 = {16, "main\056qore\072148\07227"};
static const qore_str str173 = {4, "null"};
static const qore_str str174 = {16, "main\056qore\072150\07212"};
static const qore_str str175 = {5, "hello"};
static const qore_str str176 = {16, "main\056qore\072151\07261"};
static const qore_str str177 = {16, "main\056qore\072151\07221"};
static const qore_str str178 = {10, "\173\042engine\042\072"};
static const qore_str str179 = {4, "qore"};
static const qore_str str180 = {16, "main\056qore\072151\07236"};
static const qore_str str181 = {12, "\054\042protocol\042\072"};
static const qore_str str182 = {16, "main\056qore\072151\07254"};
static const qore_str str183 = {6, "\054\042os\042\072"};
static const qore_str str184 = {16, "main\056qore\072152\07219"};
static const qore_str str185 = {4, "open"};
static const qore_str str186 = {16, "main\056qore\072156\07226"};
static const qore_str str187 = {16, "main\056qore\072156\07228"};
static const qore_str str188 = {16, "main\056qore\072156\07235"};
static const qore_str str189 = {16, "main\056qore\072157\07224"};
static const qore_str str190 = {16, "main\056qore\072159\07227"};
static const qore_str str191 = {16, "main\056qore\072159\07225"};
static const qore_str str192 = {16, "main\056qore\072161\07219"};
static const qore_str str193 = {16, "main\056qore\072163\07219"};
static const qore_str str194 = {4, "list"};
static const qore_str str195 = {16, "main\056qore\072165\07219"};
static const qore_str str196 = {6, "search"};
static const qore_str str197 = {5, "query"};
static const qore_str str198 = {16, "main\056qore\072166\07229"};
static const qore_str str199 = {5, "limit"};
static const qore_str str200 = {16, "main\056qore\072166\07253"};
static const qore_str str201 = {16, "main\056qore\072167\07219"};
static const qore_str str202 = {4, "wipe"};
static const qore_str str203 = {16, "main\056qore\072169\07225"};
static const qore_str str204 = {16, "main\056qore\072170\07225"};
static const qore_str str205 = {16, "main\056qore\072171\07228"};
static const qore_str str206 = {16, "main\056qore\072172\07220"};
static const qore_str str207 = {5, "\056note"};
static const qore_str str208 = {16, "main\056qore\072172\07247"};
static const qore_str str209 = {16, "main\056qore\072172\07286"};
static const qore_str str210 = {16, "main\056qore\072172\07288"};
static const qore_str str211 = {16, "main\056qore\072172\07297"};
static const qore_str str212 = {16, "main\056qore\072172\07273"};
static const qore_str str213 = {16, "main\056qore\072175\07219"};
static const qore_str str214 = {16, "main\056qore\072177\07219"};
static const qore_str str215 = {4, "save"};
static const qore_str str216 = {16, "main\056qore\072178\07225"};
static const qore_str str217 = {16, "main\056qore\072179\07227"};
static const qore_str str218 = {16, "main\056qore\072180\07227"};
static const qore_str str219 = {16, "main\056qore\072181\07225"};
static const qore_str str220 = {9, "\173\042title\042\072"};
static const qore_str str221 = {16, "main\056qore\072181\07239"};
static const qore_str str222 = {16, "main\056qore\072181\07255"};
static const qore_str str223 = {8, "\054\042text\042\072"};
static const qore_str str224 = {16, "main\056qore\072181\07270"};
static const qore_str str225 = {16, "main\056qore\072183\07230"};
static const qore_str str226 = {16, "main\056qore\072183\07232"};
static const qore_str str227 = {16, "main\056qore\072183\07241"};
static const qore_str str228 = {16, "main\056qore\072184\07232"};
static const qore_str str229 = {16, "main\056qore\072184\07234"};
static const qore_str str230 = {4, "\056new"};
static const qore_str str231 = {4, "chat"};
static const qore_str str232 = {16, "main\056qore\072184\07257"};
static const qore_str str233 = {16, "main\056qore\072184\07246"};
static const qore_str str234 = {16, "main\056qore\072184\07248"};
static const qore_str str235 = {16, "main\056qore\072184\07220"};
static const qore_str str236 = {16, "main\056qore\072184\07296"};
static const qore_str str237 = {16, "main\056qore\072184\07298"};
static const qore_str str238 = {16, "main\056qore\072184\07285"};
static const qore_str str239 = {16, "main\056qore\072186\07219"};
static const qore_str str240 = {16, "main\056qore\072187\07230"};
static const qore_str str241 = {16, "main\056qore\072187\07232"};
static const qore_str str242 = {16, "main\056qore\072187\07241"};
static const qore_str str243 = {16, "main\056qore\072188\07216"};
static const qore_str str244 = {16, "main\056qore\072189\07228"};
static const qore_str str245 = {16, "main\056qore\072190\07220"};
static const qore_str str246 = {16, "main\056qore\072192\07219"};
static const qore_str str247 = {4, "drop"};
static const qore_str str248 = {16, "main\056qore\072193\07226"};
static const qore_str str249 = {16, "main\056qore\072193\07228"};
static const qore_str str250 = {16, "main\056qore\072193\07237"};
static const qore_str str251 = {16, "main\056qore\072193\07213"};
static const qore_str str252 = {16, "main\056qore\072195\07219"};
static const qore_str str253 = {4, "note"};
static const qore_str str254 = {16, "main\056qore\072196\07230"};
static const qore_str str255 = {16, "main\056qore\072196\07232"};
static const qore_str str256 = {16, "main\056qore\072196\07241"};
static const qore_str str257 = {5, "value"};
static const qore_str str258 = {16, "main\056qore\072197\07216"};
static const qore_str str259 = {16, "main\056qore\072197\07266"};
static const qore_str str260 = {16, "main\056qore\072197\07248"};
static const qore_str str261 = {16, "main\056qore\072198\07221"};
static const qore_str str262 = {16, "main\056qore\072198\07264"};
static const qore_str str263 = {16, "main\056qore\072198\07250"};
static const qore_str str264 = {9, "\173\042value\042\072"};
static const qore_str str265 = {16, "main\056qore\072202\07215"};
static const qore_str str266 = {5, "\173\042n\042\072"};
static const qore_str str267 = {16, "main\056qore\072202\07225"};
static const qore_str str268 = {6, "\054\042ok\042\072"};
static const qore_str str269 = {16, "main\056qore\072202\07232"};
static const qore_str str270 = {9, "\054\042value\042\072"};
static const qore_str str271 = {16, "main\056qore\072202\07255"};
static word f0(word r0);
static word f1(word r0, word r1);
static void f2(word r0, word r1, word r2, word r3);
static void f3(word r0);
static qore_heap * f4(word r0);
static void f5(void);
static void f6(word r0);
static word f7(word r0, word r1);
static qore_heap * f8(word r0, word r1);
static qore_heap * f9(void);
static void f10(void);
static word f0(word r0) {
word r4;
word r6;
word r8;
word r10;
word r11;
word r16;
word r17;
word r18;
word r23;
word r24;
word r25;
word r33;
word r35;
word r37;
word r39;
word r40;
word r43;
word r45;
word r47;
word r49;
word r50;
word r51;
word r54;
word r56;
word r58;
word r60;
word r61;
word r62;
word r64;
word r66;
word r67;
word r69;
word r71;
word r72;
word r74;
word r75;
word r77;
word r79;
word r81;
word s0;
word s1;
word s2;
word s3;
word s4;
word s5;
word s6;
word s7;
word s8;
word s9;
word s10;
word s11;
qore_heap *const list0 = *(qore_heap **)PTR(r0);
const size_t len0 = list0->len;
unsigned char *const restrict data0 = list0->data;
goto b0;
b0:;
r4 = list_len(len0);
r6 = r4 == 0LL;
s4 = r6;
if (r6) goto b1; else goto b2;
b1:;
r11 = s4;
if (r11) goto b3; else goto b4;
b2:;
r8 = list_len(len0);
r10 = r8 > 80LL;
s4 = r10;
goto b1;
b3:;
return 0LL;
b4:;
goto b5;
b5:;
s0 = 0LL;
r16 = list_len(len0);
goto b7;
b6:;
goto b5;
b7:;
r17 = s0;
r18 = r17 < r16;
if (r18) goto b10; else goto b9;
b8:;
r77 = s0;
CHECK(__builtin_add_overflow(r77, 1LL, &r79), 0, &str2);
s0 = r79;
goto b7;
b9:;
s3 = 1LL;
r81 = s3;
return r81;
b10:;
r23 = s0;
r24 = VAL(&str2);
r25 = qore_text_byte((const void *)(list0), 1LL, r23, STR(r24));
s1 = r25;
r33 = s1;
r35 = r33 >= 48LL;
s9 = r35;
if (r35) goto b11; else goto b12;
b11:;
r37 = s1;
r39 = r37 <= 57LL;
s9 = r39;
goto b12;
b12:;
r40 = s9;
s8 = r40;
if (r40) goto b13; else goto b14;
b13:;
r51 = s8;
s7 = r51;
if (r51) goto b17; else goto b18;
b14:;
r43 = s1;
r45 = r43 >= 65LL;
s10 = r45;
if (r45) goto b15; else goto b16;
b15:;
r47 = s1;
r49 = r47 <= 90LL;
s10 = r49;
goto b16;
b16:;
r50 = s10;
s8 = r50;
goto b13;
b17:;
r62 = s7;
s6 = r62;
if (r62) goto b21; else goto b22;
b18:;
r54 = s1;
r56 = r54 >= 97LL;
s11 = r56;
if (r56) goto b19; else goto b20;
b19:;
r58 = s1;
r60 = r58 <= 122LL;
s11 = r60;
goto b20;
b20:;
r61 = s11;
s7 = r61;
goto b17;
b21:;
r67 = s6;
s5 = r67;
if (r67) goto b23; else goto b24;
b22:;
r64 = s1;
r66 = r64 == 45LL;
s6 = r66;
goto b21;
b23:;
r72 = s5;
s2 = r72;
r74 = s2;
r75 = r74 ^ 1;
if (r75) goto b25; else goto b26;
b24:;
r69 = s1;
r71 = r69 == 95LL;
s5 = r71;
goto b23;
b25:;
return 0LL;
b26:;
goto b27;
b27:;
goto b8;
b28:;
goto b27;
}
static word f1(word r0, word r1) {
word r6;
word r11;
word r13;
word r15;
word r17;
word r18;
word r19;
word r23;
word r27;
word r28;
word r29;
word r30;
word r32;
word r33;
word r37;
word r41;
word r42;
word r43;
word r44;
word r46;
word r47;
word r50;
word r51;
word r53;
word r54;
word s0;
word s1;
word s2;
word s3;
word s4;
word s5;
word s6;
word s7;
word s8;
word s9;
qore_heap *const list0 = *(qore_heap **)PTR(r0);
const size_t len0 = list0->len;
unsigned char *const restrict data0 = list0->data;
goto b0;
b0:;
s0 = r1;
r6 = s0;
s1 = r6;
goto b1;
b1:;
r11 = s1;
r13 = r11 > 0LL;
s7 = r13;
if (r13) goto b2; else goto b3;
b2:;
r15 = s1;
r17 = list_len(len0);
r18 = r15 < r17;
s7 = r18;
goto b3;
b3:;
r19 = s7;
s6 = r19;
if (r19) goto b4; else goto b5;
b4:;
r23 = s1;
s2 = r23;
r27 = s2;
r28 = VAL(&str14);
r29 = qore_text_byte((const void *)(list0), 1LL, r27, STR(r28));
s8 = r29;
r30 = s8;
r32 = r30 >= 128LL;
s6 = r32;
goto b5;
b5:;
r33 = s6;
s5 = r33;
if (r33) goto b6; else goto b7;
b6:;
r37 = s1;
s3 = r37;
r41 = s3;
r42 = VAL(&str15);
r43 = qore_text_byte((const void *)(list0), 1LL, r41, STR(r42));
s9 = r43;
r44 = s9;
r46 = r44 < 192LL;
s5 = r46;
goto b7;
b7:;
r47 = s5;
if (r47) goto b8; else goto b9;
b8:;
r50 = s1;
CHECK(__builtin_sub_overflow(r50, 1LL, &r51), 0, &str16);
s1 = r51;
goto b1;
b9:;
r53 = s1;
s4 = r53;
r54 = s4;
return r54;
}
static void f2(word r0, word r1, word r2, word r3) {
word r25;
word r26;
qore_heap * r27;
qore_heap * r28;
word r30;
qore_heap * r33;
qore_heap * r35;
qore_heap * r38;
qore_heap * r40;
qore_heap * r41;
qore_heap * r44;
word r48;
qore_heap * r50;
word r55;
word r56;
qore_heap * r57;
qore_heap * r58;
word r60;
qore_heap * r63;
qore_heap * r65;
qore_heap * r68;
qore_heap * r70;
qore_heap * r71;
qore_heap * r74;
word r78;
qore_heap * r80;
word r85;
word r86;
qore_heap * r87;
qore_heap * r88;
word r90;
qore_heap * r93;
qore_heap * r95;
qore_heap * r98;
qore_heap * r100;
qore_heap * r101;
qore_heap * r104;
word r108;
qore_heap * r110;
word r115;
word r116;
qore_heap * r117;
qore_heap * r118;
word r120;
qore_heap * r123;
qore_heap * r125;
qore_heap * r128;
qore_heap * r130;
qore_heap * r131;
word r136;
qore_heap * r137;
qore_heap * r138;
qore_heap * r141;
qore_heap * r144;
word r146;
qore_heap * r148;
qore_heap * r151;
qore_heap * s0;
qore_heap * s1;
qore_heap * s2;
qore_heap * s3;
qore_heap * s4;
qore_heap * s5;
qore_heap * s6;
qore_heap * s7;
qore_heap * s8;
qore_heap * s9;
qore_heap * s10;
qore_heap * s11;
qore_heap * s12;
qore_heap *const list0 = *(qore_heap **)PTR(r0);
const size_t len0 = list0->len;
unsigned char *const restrict data0 = list0->data;
qore_heap *const list1 = *(qore_heap **)PTR(r1);
const size_t len1 = list1->len;
unsigned char *const restrict data1 = list1->data;
qore_heap *const list2 = *(qore_heap **)PTR(r2);
const size_t len2 = list2->len;
unsigned char *const restrict data2 = list2->data;
qore_heap *const list3 = *(qore_heap **)PTR(r3);
const size_t len3 = list3->len;
unsigned char *const restrict data3 = list3->data;
goto b0;
b0:;
s0 = ((qore_heap *)0);
s1 = ((qore_heap *)0);
s2 = ((qore_heap *)0);
s3 = ((qore_heap *)0);
s4 = ((qore_heap *)0);
s5 = ((qore_heap *)0);
s6 = ((qore_heap *)0);
s7 = ((qore_heap *)0);
s8 = ((qore_heap *)0);
r25 = VAL(&str17);
r26 = VAL(&str18);
r27 = qore_text_new(STR(r26), STR(r25));
r28 = s0;
qore_heap_drop(r28);
s0 = ((qore_heap *)0);
s0 = r27;
r30 = VAL(&str19);
r33 = s0;
qore_text_append_text(r33, list0, STR(r30));
r35 = s0;
s0 = ((qore_heap *)0);
s9 = r35;
r38 = s0;
qore_heap_drop(r38);
s0 = ((qore_heap *)0);
r40 = s9;
r41 = s1;
qore_heap_drop(r41);
s1 = ((qore_heap *)0);
s1 = r40;
r44 = s1;
r48 = VAL(&str20);
qore_db_set((const void *)(r44), 1LL, (const void *)(list1), 1LL, STR(r48));
r50 = s1;
qore_heap_drop(r50);
s1 = ((qore_heap *)0);
r55 = VAL(&str21);
r56 = VAL(&str22);
r57 = qore_text_new(STR(r56), STR(r55));
r58 = s2;
qore_heap_drop(r58);
s2 = ((qore_heap *)0);
s2 = r57;
r60 = VAL(&str23);
r63 = s2;
qore_text_append_text(r63, list0, STR(r60));
r65 = s2;
s2 = ((qore_heap *)0);
s10 = r65;
r68 = s2;
qore_heap_drop(r68);
s2 = ((qore_heap *)0);
r70 = s10;
r71 = s3;
qore_heap_drop(r71);
s3 = ((qore_heap *)0);
s3 = r70;
r74 = s3;
r78 = VAL(&str24);
qore_db_set((const void *)(r74), 1LL, (const void *)(list2), 1LL, STR(r78));
r80 = s3;
qore_heap_drop(r80);
s3 = ((qore_heap *)0);
r85 = VAL(&str25);
r86 = VAL(&str26);
r87 = qore_text_new(STR(r86), STR(r85));
r88 = s4;
qore_heap_drop(r88);
s4 = ((qore_heap *)0);
s4 = r87;
r90 = VAL(&str27);
r93 = s4;
qore_text_append_text(r93, list0, STR(r90));
r95 = s4;
s4 = ((qore_heap *)0);
s11 = r95;
r98 = s4;
qore_heap_drop(r98);
s4 = ((qore_heap *)0);
r100 = s11;
r101 = s5;
qore_heap_drop(r101);
s5 = ((qore_heap *)0);
s5 = r100;
r104 = s5;
r108 = VAL(&str28);
qore_db_set((const void *)(r104), 1LL, (const void *)(list3), 1LL, STR(r108));
r110 = s5;
qore_heap_drop(r110);
s5 = ((qore_heap *)0);
r115 = VAL(&str29);
r116 = VAL(&str30);
r117 = qore_text_new(STR(r116), STR(r115));
r118 = s6;
qore_heap_drop(r118);
s6 = ((qore_heap *)0);
s6 = r117;
r120 = VAL(&str31);
r123 = s6;
qore_text_append_text(r123, list0, STR(r120));
r125 = s6;
s6 = ((qore_heap *)0);
s12 = r125;
r128 = s6;
qore_heap_drop(r128);
s6 = ((qore_heap *)0);
r130 = s12;
r131 = s7;
qore_heap_drop(r131);
s7 = ((qore_heap *)0);
s7 = r130;
r136 = VAL(&str32);
r137 = qore_text_lower((const void *)(list3), 1LL, STR(r136));
r138 = s8;
qore_heap_drop(r138);
s8 = ((qore_heap *)0);
s8 = r137;
r141 = s7;
r144 = s8;
r146 = VAL(&str33);
qore_db_set((const void *)(r141), 1LL, (const void *)(r144), 1LL, STR(r146));
r148 = s8;
qore_heap_drop(r148);
s8 = ((qore_heap *)0);
r151 = s7;
qore_heap_drop(r151);
s7 = ((qore_heap *)0);
return;
}
static void f3(word r0) {
word r6;
word r8;
word r10;
word r12;
word r17;
word r18;
word r22;
word *r23;
word r24;
word r29;
word r30;
qore_heap * r31;
qore_heap * r32;
word r34;
word r36;
qore_heap * r38;
word r39;
word r40;
qore_heap * r42;
word r43;
qore_heap * r46;
qore_heap * r48;
qore_heap * r51;
qore_heap * r53;
qore_heap * r54;
qore_heap * r57;
word r59;
word r60;
qore_heap * r62;
word r64;
word r65;
word r67;
word s0[4];
word s1;
word s2;
qore_heap * s3;
qore_heap * s4;
word s5;
qore_heap * s6;
qore_heap *const list0 = *(qore_heap **)PTR(r0);
const size_t len0 = list0->len;
unsigned char *const restrict data0 = list0->data;
goto b0;
b0:;
s3 = ((qore_heap *)0);
s4 = ((qore_heap *)0);
r6 = VAL(&str34);
(s0 + 0)[0] = r6;
r8 = VAL(&str35);
(s0 + 1)[0] = r8;
r10 = VAL(&str36);
(s0 + 2)[0] = r10;
r12 = VAL(&str37);
(s0 + 3)[0] = r12;
s1 = 0LL;
goto b1;
b1:;
r17 = s1;
r18 = r17 < 4LL;
if (r18) goto b4; else goto b3;
b2:;
r65 = s1;
CHECK(__builtin_add_overflow(r65, 1LL, &r67), 0, &str38);
s1 = r67;
goto b1;
b3:;
return;
b4:;
r22 = s1;
CHECK((uword)r22 >= 4ULL, 2, &str39);
r23 = (s0 + 0) + r22 * 1;
r24 = r23[0];
s2 = r24;
r29 = VAL(&str40);
r30 = VAL(&str41);
r31 = qore_text_new(STR(r30), STR(r29));
r32 = s3;
qore_heap_drop(r32);
s3 = ((qore_heap *)0);
s3 = r31;
r34 = VAL(&str42);
r36 = s2;
r38 = s3;
append_str(r38, STR(r36), STR(r34));
r39 = VAL(&str40);
r40 = VAL(&str43);
r42 = s3;
append_str(r42, STR(r40), STR(r39));
r43 = VAL(&str44);
r46 = s3;
qore_text_append_text(r46, list0, STR(r43));
r48 = s3;
s3 = ((qore_heap *)0);
s6 = r48;
r51 = s3;
qore_heap_drop(r51);
s3 = ((qore_heap *)0);
r53 = s6;
r54 = s4;
qore_heap_drop(r54);
s4 = ((qore_heap *)0);
s4 = r53;
r57 = s4;
r59 = VAL(&str38);
r60 = qore_db_remove((const void *)(r57), 1LL, STR(r59));
s5 = r60;
r62 = s4;
qore_heap_drop(r62);
s4 = ((qore_heap *)0);
r64 = s5;
goto b2;
}
static qore_heap * f4(word r0) {
word r7;
word r8;
qore_heap * r9;
qore_heap * r10;
qore_heap * r13;
word r15;
word r17;
word r18;
qore_heap * r21;
word r22;
qore_heap * r24;
word r28;
word r29;
qore_heap * r30;
word r31;
word r32;
qore_heap * r33;
qore_heap * r35;
qore_heap * r37;
word s0;
qore_heap * s1;
word s2;
qore_heap * s3;
goto b0;
b0:;
s0 = r0;
s1 = ((qore_heap *)0);
r7 = s0;
r8 = VAL(&str45);
r9 = qore_db_key(r7, STR(r8));
r10 = s1;
qore_heap_drop(r10);
s1 = ((qore_heap *)0);
s1 = r9;
r13 = s1;
r15 = VAL(&str18);
r17 = VAL(&str46);
r18 = qore_text_starts_with((const void *)(r13), 1LL, (const void *)(r15), 0LL, STR(r17));
if (r18) goto b1; else goto b2;
b1:;
r21 = s1;
r22 = list_len(r21->len);
s2 = r22;
r24 = s1;
r28 = s2;
r29 = VAL(&str47);
r30 = qore_text_slice((const void *)(r24), 1LL, 6LL, r28, STR(r29));
s3 = r30;
goto b3;
b2:;
r31 = VAL(&str48);
r32 = VAL(&str41);
r33 = qore_text_new(STR(r32), STR(r31));
s3 = r33;
goto b3;
b3:;
r35 = s1;
qore_heap_drop(r35);
s1 = ((qore_heap *)0);
r37 = s3;
return r37;
}
static void f5(void) {
word r2;
word r3;
word r5;
word r10;
word r11;
word r13;
word r15;
word r16;
qore_heap * r17;
qore_heap * r18;
qore_heap * r19;
qore_heap * r22;
word r24;
word r25;
qore_heap * r27;
word r29;
word s0;
qore_heap * s1;
word s2;
qore_heap * s3;
goto b0;
b0:;
s1 = ((qore_heap *)0);
goto b1;
b1:;
r2 = VAL(&str49);
r3 = qore_db_len(STR(r2));
r5 = r3 > 0LL;
if (r5) goto b2; else goto b3;
b2:;
r10 = VAL(&str50);
r11 = qore_db_len(STR(r10));
CHECK(__builtin_sub_overflow(r11, 1LL, &r13), 0, &str50);
s0 = r13;
r15 = s0;
r16 = VAL(&str51);
r17 = qore_db_key(r15, STR(r16));
s3 = r17;
r18 = s3;
r19 = s1;
qore_heap_drop(r19);
s1 = ((qore_heap *)0);
s1 = r18;
r22 = s1;
r24 = VAL(&str52);
r25 = qore_db_remove((const void *)(r22), 1LL, STR(r24));
s2 = r25;
r27 = s1;
qore_heap_drop(r27);
s1 = ((qore_heap *)0);
r29 = s2;
goto b1;
b3:;
return;
}
static void f6(word r0) {
word r18;
qore_heap * r19;
qore_heap * r20;
qore_heap * r25;
word r27;
word r29;
word r30;
word r31;
word r32;
qore_heap * r35;
word r37;
word r40;
word r41;
qore_heap * r42;
qore_heap * r43;
qore_heap * r46;
word r48;
word r50;
word r51;
word r52;
qore_heap * r54;
qore_heap * r57;
qore_heap * r60;
word r69;
word r70;
qore_heap * r71;
qore_heap * r72;
word r74;
qore_heap * r77;
word r78;
word r79;
qore_heap * r81;
word r82;
qore_heap * r84;
qore_heap * r86;
qore_heap * r88;
qore_heap * r91;
qore_heap * r93;
qore_heap * r94;
qore_heap * r97;
word r99;
qore_heap * r100;
qore_heap * r102;
qore_heap * r104;
qore_heap * r105;
qore_heap * r108;
word r110;
word r113;
qore_heap * r114;
qore_heap * r116;
qore_heap * r118;
qore_heap * r119;
qore_heap * r122;
word r124;
word r125;
word r126;
qore_heap * r128;
qore_heap * r131;
qore_heap * r134;
qore_heap * r140;
word r141;
word r143;
qore_heap * r145;
word r149;
word r150;
qore_heap * r151;
qore_heap * r152;
qore_heap * r153;
qore_heap * r159;
word r161;
word r163;
qore_heap * r164;
qore_heap * r168;
word r170;
word r172;
qore_heap * r173;
qore_heap * r177;
word r179;
word r181;
qore_heap * r182;
qore_heap * r183;
qore_heap * r185;
qore_heap * r187;
qore_heap * r190;
qore_heap * r193;
qore_heap * r196;
word r198;
word r200;
qore_heap * r202;
qore_heap * s0;
word s1;
qore_heap * s2;
qore_heap * s3;
qore_heap * s4;
qore_heap * s5;
qore_heap * s6;
word s7;
word s8[1];
qore_heap * s9;
qore_heap * s10;
qore_heap * s11;
qore_heap * s12;
word s13[1];
word s14[1];
word s15[1];
qore_heap *const list0 = *(qore_heap **)PTR(r0);
const size_t len0 = list0->len;
unsigned char *const restrict data0 = list0->data;
goto b0;
b0:;
s0 = ((qore_heap *)0);
s2 = ((qore_heap *)0);
s3 = ((qore_heap *)0);
s4 = ((qore_heap *)0);
s5 = ((qore_heap *)0);
s6 = ((qore_heap *)0);
((qore_heap **)(s8 + 0))[0] = ((qore_heap *)0);
r18 = VAL(&str53);
r19 = qore_file_list((const void *)(list0), 1LL, STR(r18));
r20 = s0;
qore_heap_drop(r20);
s0 = ((qore_heap *)0);
s0 = r19;
s1 = 0LL;
r25 = s0;
r27 = VAL(&str54);
r29 = VAL(&str55);
r30 = qore_text_parts((const void *)(r25), 1LL, (const void *)(r27), 0LL, STR(r29));
goto b1;
b1:;
r31 = s1;
r32 = r31 < r30;
if (r32) goto b4; else goto b3;
b2:;
r198 = s1;
CHECK(__builtin_add_overflow(r198, 1LL, &r200), 0, &str56);
s1 = r200;
goto b1;
b3:;
r202 = s0;
qore_heap_drop(r202);
s0 = ((qore_heap *)0);
return;
b4:;
r35 = s0;
r37 = VAL(&str54);
r40 = s1;
r41 = VAL(&str56);
r42 = qore_text_part((const void *)(r35), 1LL, (const void *)(r37), 0LL, r40, STR(r41));
r43 = s2;
qore_heap_drop(r43);
s2 = ((qore_heap *)0);
s2 = r42;
r46 = s2;
r48 = VAL(&str57);
r50 = VAL(&str58);
r51 = qore_text_ends_with((const void *)(r46), 1LL, (const void *)(r48), 0LL, STR(r50));
r52 = r51 ^ 1;
if (r52) goto b5; else goto b6;
b5:;
r54 = ((qore_heap **)(s8 + 0))[0];
qore_heap_drop(r54);
((qore_heap **)(s8 + 0))[0] = ((qore_heap *)0);
r57 = s6;
qore_heap_drop(r57);
s6 = ((qore_heap *)0);
r60 = s2;
qore_heap_drop(r60);
s2 = ((qore_heap *)0);
goto b2;
b6:;
goto b7;
b7:;
r69 = VAL(&str60);
r70 = VAL(&str41);
r71 = qore_text_new(STR(r70), STR(r69));
r72 = s3;
qore_heap_drop(r72);
s3 = ((qore_heap *)0);
s3 = r71;
r74 = VAL(&str61);
r77 = s3;
qore_text_append_text(r77, list0, STR(r74));
r78 = VAL(&str60);
r79 = VAL(&str62);
r81 = s3;
append_str(r81, STR(r79), STR(r78));
r82 = VAL(&str63);
r84 = s2;
r86 = s3;
qore_text_append_text(r86, r84, STR(r82));
r88 = s3;
s3 = ((qore_heap *)0);
s11 = r88;
r91 = s3;
qore_heap_drop(r91);
s3 = ((qore_heap *)0);
r93 = s11;
r94 = s4;
qore_heap_drop(r94);
s4 = ((qore_heap *)0);
s4 = r93;
r97 = s4;
r99 = VAL(&str64);
r100 = qore_file_read((const void *)(r97), 1LL, STR(r99));
s10 = r100;
r102 = s4;
qore_heap_drop(r102);
s4 = ((qore_heap *)0);
r104 = s10;
r105 = s5;
qore_heap_drop(r105);
s5 = ((qore_heap *)0);
s5 = r104;
r108 = s5;
r110 = VAL(&str54);
r113 = VAL(&str64);
r114 = qore_text_part((const void *)(r108), 1LL, (const void *)(r110), 0LL, 0LL, STR(r113));
s9 = r114;
r116 = s5;
qore_heap_drop(r116);
s5 = ((qore_heap *)0);
r118 = s9;
r119 = s6;
qore_heap_drop(r119);
s6 = ((qore_heap *)0);
s6 = r118;
r122 = s6;
r124 = VAL(&str65);
r125 = qore_text_is_json((const void *)(r122), 1LL, STR(r124));
r126 = r125 ^ 1;
if (r126) goto b9; else goto b10;
b8:;
goto b7;
b9:;
r128 = ((qore_heap **)(s8 + 0))[0];
qore_heap_drop(r128);
((qore_heap **)(s8 + 0))[0] = ((qore_heap *)0);
r131 = s6;
qore_heap_drop(r131);
s6 = ((qore_heap *)0);
r134 = s2;
qore_heap_drop(r134);
s2 = ((qore_heap *)0);
goto b2;
b10:;
goto b11;
b11:;
r140 = s2;
r141 = list_len(r140->len);
CHECK(__builtin_sub_overflow(r141, 5LL, &r143), 0, &str67);
s7 = r143;
r145 = s2;
r149 = s7;
r150 = VAL(&str68);
r151 = qore_text_slice((const void *)(r145), 1LL, 0LL, r149, STR(r150));
s12 = r151;
r152 = s12;
r153 = ((qore_heap **)(s8 + 0))[0];
qore_heap_drop(r153);
((qore_heap **)(s8 + 0))[0] = ((qore_heap *)0);
((qore_heap **)(s8 + 0))[0] = r152;
((qore_heap **)(s13 + 0))[0] = ((qore_heap *)0);
r159 = s6;
r161 = VAL(&str34);
r163 = VAL(&str69);
r164 = qore_text_json_get((const void *)(r159), 1LL, (const void *)(r161), 0LL, STR(r163));
((qore_heap **)(s13 + 0))[0] = r164;
((qore_heap **)(s14 + 0))[0] = ((qore_heap *)0);
r168 = s6;
r170 = VAL(&str35);
r172 = VAL(&str70);
r173 = qore_text_json_get((const void *)(r168), 1LL, (const void *)(r170), 0LL, STR(r172));
((qore_heap **)(s14 + 0))[0] = r173;
((qore_heap **)(s15 + 0))[0] = ((qore_heap *)0);
r177 = s6;
r179 = VAL(&str36);
r181 = VAL(&str71);
r182 = qore_text_json_get((const void *)(r177), 1LL, (const void *)(r179), 0LL, STR(r181));
((qore_heap **)(s15 + 0))[0] = r182;
f2(VAL(s8 + 0), VAL(s13 + 0), VAL(s14 + 0), VAL(s15 + 0));
r183 = ((qore_heap **)(s13 + 0))[0];
qore_heap_drop(r183);
((qore_heap **)(s13 + 0))[0] = ((qore_heap *)0);
r185 = ((qore_heap **)(s14 + 0))[0];
qore_heap_drop(r185);
((qore_heap **)(s14 + 0))[0] = ((qore_heap *)0);
r187 = ((qore_heap **)(s15 + 0))[0];
qore_heap_drop(r187);
((qore_heap **)(s15 + 0))[0] = ((qore_heap *)0);
r190 = ((qore_heap **)(s8 + 0))[0];
qore_heap_drop(r190);
((qore_heap **)(s8 + 0))[0] = ((qore_heap *)0);
r193 = s6;
qore_heap_drop(r193);
s6 = ((qore_heap *)0);
r196 = s2;
qore_heap_drop(r196);
s2 = ((qore_heap *)0);
goto b2;
b12:;
goto b11;
}
static word f7(word r0, word r1) {
word r7;
word r8;
word r10;
word r11;
word s0;
qore_heap *const list0 = *(qore_heap **)PTR(r0);
const size_t len0 = list0->len;
unsigned char *const restrict data0 = list0->data;
qore_heap *const list1 = *(qore_heap **)PTR(r1);
const size_t len1 = list1->len;
unsigned char *const restrict data1 = list1->data;
goto b0;
b0:;
r7 = VAL(&str72);
r8 = qore_text_parts((const void *)(list0), 1LL, (const void *)(list1), 1LL, STR(r7));
CHECK(__builtin_sub_overflow(r8, 1LL, &r10), 0, &str72);
s0 = r10;
r11 = s0;
return r11;
}
static qore_heap * f8(word r0, word r1) {
word r59;
qore_heap * r60;
qore_heap * r61;
qore_heap * r65;
word r67;
qore_heap * r68;
qore_heap * r69;
word r72;
qore_heap * r77;
word r78;
word r80;
word r83;
word r84;
word r85;
word r86;
word r89;
qore_heap * r90;
qore_heap * r91;
qore_heap * r94;
word r95;
word r97;
qore_heap * r99;
qore_heap * r102;
qore_heap * r105;
word r112;
word r113;
qore_heap * r114;
qore_heap * r115;
word r117;
qore_heap * r119;
qore_heap * r121;
qore_heap * r123;
qore_heap * r126;
qore_heap * r128;
qore_heap * r129;
qore_heap * r132;
word r134;
qore_heap * r135;
qore_heap * r137;
qore_heap * r139;
qore_heap * r140;
word r149;
word r150;
qore_heap * r151;
qore_heap * r152;
word r154;
qore_heap * r156;
qore_heap * r158;
qore_heap * r160;
qore_heap * r163;
qore_heap * r165;
qore_heap * r166;
qore_heap * r169;
word r171;
qore_heap * r172;
qore_heap * r174;
qore_heap * r176;
qore_heap * r177;
qore_heap * r180;
word r182;
qore_heap * r183;
qore_heap * r185;
qore_heap * r187;
qore_heap * r188;
qore_heap * r194;
qore_heap * r197;
word r199;
word r200;
word r202;
word r204;
word r207;
word r208;
qore_heap * r210;
qore_heap * r213;
word r215;
word r216;
word r219;
word r220;
qore_heap * r226;
word r228;
word r230;
word r231;
word r232;
word r233;
qore_heap * r236;
word r238;
word r241;
word r242;
qore_heap * r243;
qore_heap * r244;
qore_heap * r247;
word r248;
word r250;
qore_heap * r252;
qore_heap * r256;
qore_heap * r259;
word r261;
word r262;
qore_heap * r265;
qore_heap * r268;
word r270;
word r271;
word r274;
word r276;
word r278;
word r279;
word r280;
qore_heap * r284;
word r287;
word r289;
word r291;
word r294;
word r297;
word r298;
word r302;
word r305;
word r307;
word r310;
word r311;
word r313;
word r314;
qore_heap * r316;
word r318;
word r320;
word r322;
word r323;
word r326;
word r329;
word r332;
qore_heap * r336;
qore_heap * r339;
qore_heap * r342;
word r344;
word r346;
word r348;
word r349;
qore_heap * r350;
qore_heap * r351;
word r357;
word r359;
word r360;
word r362;
word r365;
word r366;
word r367;
word r374;
word r375;
word r376;
word r378;
word r379;
word *r382;
word *r383;
word r384;
word r386;
word r389;
word r391;
word r393;
word r394;
word *r397;
word *r398;
word r399;
word r401;
word r402;
word *r405;
word *r406;
word r407;
word r408;
word r409;
word r411;
word r413;
word r415;
word r418;
word r419;
word *r422;
word r425;
word r426;
word *r429;
word *r430;
word r433;
qore_heap * r434;
qore_heap * r435;
word r442;
word r443;
qore_heap * r444;
qore_heap * r445;
word r447;
qore_heap * r449;
qore_heap * r451;
qore_heap * r453;
qore_heap * r456;
qore_heap * r458;
qore_heap * r459;
qore_heap * r462;
word r464;
qore_heap * r465;
qore_heap * r467;
qore_heap * r469;
qore_heap * r470;
qore_heap * r474;
word r478;
qore_heap * r479;
qore_heap * r480;
word r484;
word r486;
word r492;
word r494;
word r497;
word r499;
word r501;
word r502;
word r506;
word r508;
word r513;
qore_heap * r515;
word r516;
word r517;
word r519;
qore_heap * r521;
word r522;
word r523;
word r524;
qore_heap * r526;
word r529;
word r531;
word r532;
qore_heap * r533;
qore_heap * r535;
word r538;
word r540;
word r541;
word r542;
qore_heap * r544;
word r552;
word r553;
qore_heap * r554;
qore_heap * r555;
word r557;
qore_heap * r559;
qore_heap * r561;
qore_heap * r563;
qore_heap * r566;
qore_heap * r568;
qore_heap * r569;
qore_heap * r572;
word r574;
qore_heap * r575;
qore_heap * r577;
qore_heap * r579;
qore_heap * r580;
word r587;
word r588;
qore_heap * r589;
qore_heap * r590;
word r592;
qore_heap * r594;
qore_heap * r596;
qore_heap * r598;
qore_heap * r601;
qore_heap * r603;
qore_heap * r604;
qore_heap * r607;
word r609;
qore_heap * r610;
qore_heap * r612;
qore_heap * r614;
qore_heap * r615;
word r618;
word r619;
qore_heap * r620;
qore_heap * r621;
qore_heap * r624;
qore_heap * r627;
word r628;
word r629;
word r630;
qore_heap * r632;
qore_heap * r634;
qore_heap * r637;
word r638;
word r639;
word r640;
qore_heap * r642;
qore_heap * r644;
qore_heap * r647;
word r648;
word r649;
word r650;
qore_heap * r652;
qore_heap * r654;
qore_heap * r657;
word r658;
word r659;
word r660;
qore_heap * r662;
qore_heap * r664;
qore_heap * r667;
qore_heap * r670;
qore_heap * r673;
qore_heap * r675;
qore_heap * r676;
word r678;
qore_heap * r680;
qore_heap * r682;
qore_heap * r684;
word r688;
word r689;
qore_heap * r691;
qore_heap * r694;
qore_heap * r697;
word r699;
word r700;
qore_heap * r702;
qore_heap * r704;
qore_heap * r707;
qore_heap * r713;
qore_heap * r716;
qore_heap * r718;
word s0;
qore_heap * s1;
qore_heap * s2;
qore_heap s3 = {0};
word s4;
qore_heap * s5;
qore_heap * s6;
qore_heap * s7;
word s8[1];
qore_heap * s9;
qore_heap * s10;
qore_heap * s11;
qore_heap * s12;
word s13;
word s14;
word s15;
word s16;
word s17[1];
word s18;
word s19;
word s20;
qore_heap * s21;
word s22;
word s23;
word s24;
word s25[3];
qore_heap * s26;
qore_heap * s27;
qore_heap * s28;
word s29[1];
qore_heap * s30;
word s31;
word s32;
word s33;
qore_heap * s34;
qore_heap * s35;
qore_heap * s36;
qore_heap * s37;
qore_heap * s38;
qore_heap * s39;
qore_heap * s40;
qore_heap * s41;
qore_heap * s42;
qore_heap * s43;
qore_heap * s44;
qore_heap * s45;
qore_heap * s46;
qore_heap * s47;
word s48;
word s49;
word s50[3];
word s51;
word s52;
qore_heap * s53;
qore_heap * s54;
word s55;
word s56;
qore_heap * s57;
qore_heap * s58;
qore_heap * s59;
qore_heap * s60;
qore_heap * s61;
qore_heap *const list0 = *(qore_heap **)PTR(r0);
const size_t len0 = list0->len;
unsigned char *const restrict data0 = list0->data;
_Bool fast0;
goto b0;
b0:;
s0 = r1;
s1 = ((qore_heap *)0);
s2 = ((qore_heap *)0);
s3 = (qore_heap){.width = 0};
s5 = ((qore_heap *)0);
s6 = ((qore_heap *)0);
s7 = ((qore_heap *)0);
((qore_heap **)(s8 + 0))[0] = ((qore_heap *)0);
s9 = ((qore_heap *)0);
s10 = ((qore_heap *)0);
s11 = ((qore_heap *)0);
s12 = ((qore_heap *)0);
((qore_heap **)(s17 + 0))[0] = ((qore_heap *)0);
s21 = ((qore_heap *)0);
s26 = ((qore_heap *)0);
s27 = ((qore_heap *)0);
s28 = ((qore_heap *)0);
((qore_heap **)(s29 + 0))[0] = ((qore_heap *)0);
s30 = ((qore_heap *)0);
s34 = ((qore_heap *)0);
s35 = ((qore_heap *)0);
s36 = ((qore_heap *)0);
s37 = ((qore_heap *)0);
s38 = ((qore_heap *)0);
s39 = ((qore_heap *)0);
s40 = ((qore_heap *)0);
s41 = ((qore_heap *)0);
r59 = VAL(&str73);
r60 = qore_text_lower((const void *)(list0), 1LL, STR(r59));
r61 = s1;
qore_heap_drop(r61);
s1 = ((qore_heap *)0);
s1 = r60;
r65 = s1;
r67 = VAL(&str74);
r68 = qore_text_trim((const void *)(r65), 1LL, STR(r67));
r69 = s2;
qore_heap_drop(r69);
s2 = ((qore_heap *)0);
s2 = r68;
r72 = VAL(&str75);
count_header(STR(r72));
drop_local((&s3));
s3 = (qore_heap){.width = 0};
s3 = (qore_heap){.width = 24};
r77 = s2;
r78 = list_len(r77->len);
r80 = r78 > 0LL;
if (r80) goto b1; else goto b2;
b1:;
s4 = 0LL;
r83 = VAL(&str77);
r84 = qore_db_len(STR(r83));
goto b4;
b2:;
goto b3;
b3:;
r348 = VAL(&str103);
r349 = VAL(&str104);
r350 = qore_text_new(STR(r349), STR(r348));
r351 = s21;
qore_heap_drop(r351);
s21 = ((qore_heap *)0);
s21 = r350;
s22 = 0LL;
goto b44;
b4:;
r85 = s4;
r86 = r85 < r84;
if (r86) goto b7; else goto b6;
b5:;
r344 = s4;
CHECK(__builtin_add_overflow(r344, 1LL, &r346), 0, &str78);
s4 = r346;
goto b4;
b6:;
goto b3;
b7:;
r89 = s4;
r90 = f4(r89);
r91 = s5;
qore_heap_drop(r91);
s5 = ((qore_heap *)0);
s5 = r90;
r94 = s5;
r95 = list_len(r94->len);
r97 = r95 == 0LL;
if (r97) goto b8; else goto b9;
b8:;
r99 = s12;
qore_heap_drop(r99);
s12 = ((qore_heap *)0);
r102 = ((qore_heap **)(s8 + 0))[0];
qore_heap_drop(r102);
((qore_heap **)(s8 + 0))[0] = ((qore_heap *)0);
r105 = s5;
qore_heap_drop(r105);
s5 = ((qore_heap *)0);
goto b5;
b9:;
goto b10;
b10:;
r112 = VAL(&str80);
r113 = VAL(&str30);
r114 = qore_text_new(STR(r113), STR(r112));
r115 = s6;
qore_heap_drop(r115);
s6 = ((qore_heap *)0);
s6 = r114;
r117 = VAL(&str81);
r119 = s5;
r121 = s6;
qore_text_append_text(r121, r119, STR(r117));
r123 = s6;
s6 = ((qore_heap *)0);
s44 = r123;
r126 = s6;
qore_heap_drop(r126);
s6 = ((qore_heap *)0);
r128 = s44;
r129 = s7;
qore_heap_drop(r129);
s7 = ((qore_heap *)0);
s7 = r128;
r132 = s7;
r134 = VAL(&str82);
r135 = qore_db_get((const void *)(r132), 1LL, STR(r134));
s43 = r135;
r137 = s7;
qore_heap_drop(r137);
s7 = ((qore_heap *)0);
r139 = s43;
r140 = ((qore_heap **)(s8 + 0))[0];
qore_heap_drop(r140);
((qore_heap **)(s8 + 0))[0] = ((qore_heap *)0);
((qore_heap **)(s8 + 0))[0] = r139;
r149 = VAL(&str83);
r150 = VAL(&str18);
r151 = qore_text_new(STR(r150), STR(r149));
r152 = s9;
qore_heap_drop(r152);
s9 = ((qore_heap *)0);
s9 = r151;
r154 = VAL(&str84);
r156 = s5;
r158 = s9;
qore_text_append_text(r158, r156, STR(r154));
r160 = s9;
s9 = ((qore_heap *)0);
s47 = r160;
r163 = s9;
qore_heap_drop(r163);
s9 = ((qore_heap *)0);
r165 = s47;
r166 = s10;
qore_heap_drop(r166);
s10 = ((qore_heap *)0);
s10 = r165;
r169 = s10;
r171 = VAL(&str85);
r172 = qore_db_get((const void *)(r169), 1LL, STR(r171));
s46 = r172;
r174 = s10;
qore_heap_drop(r174);
s10 = ((qore_heap *)0);
r176 = s46;
r177 = s11;
qore_heap_drop(r177);
s11 = ((qore_heap *)0);
s11 = r176;
r180 = s11;
r182 = VAL(&str85);
r183 = qore_text_lower((const void *)(r180), 1LL, STR(r182));
s45 = r183;
r185 = s11;
qore_heap_drop(r185);
s11 = ((qore_heap *)0);
r187 = s45;
r188 = s12;
qore_heap_drop(r188);
s12 = ((qore_heap *)0);
s12 = r187;
s13 = 0LL;
r194 = ((qore_heap **)(s8 + 0))[0];
r197 = s2;
r199 = VAL(&str86);
r200 = qore_text_find((const void *)(r194), 1LL, (const void *)(r197), 1LL, STR(r199));
s14 = r200;
r202 = s14;
r204 = r202 >= 0LL;
if (r204) goto b12; else goto b13;
b11:;
goto b10;
b12:;
r207 = s13;
CHECK(__builtin_add_overflow(r207, 40LL, &r208), 0, &str88);
s13 = r208;
goto b14;
b13:;
goto b14;
b14:;
r210 = s12;
r213 = s2;
r215 = VAL(&str89);
r216 = qore_text_contains((const void *)(r210), 1LL, (const void *)(r213), 1LL, STR(r215));
if (r216) goto b15; else goto b16;
b15:;
r219 = s13;
CHECK(__builtin_add_overflow(r219, 200LL, &r220), 0, &str90);
s13 = r220;
goto b17;
b16:;
goto b17;
b17:;
s15 = 1LL;
s16 = 0LL;
r226 = s2;
r228 = VAL(&str43);
r230 = VAL(&str91);
r231 = qore_text_parts((const void *)(r226), 1LL, (const void *)(r228), 0LL, STR(r230));
goto b18;
b18:;
r232 = s16;
r233 = r232 < r231;
if (r233) goto b21; else goto b20;
b19:;
r318 = s16;
CHECK(__builtin_add_overflow(r318, 1LL, &r320), 0, &str92);
s16 = r320;
goto b18;
b20:;
r322 = s15;
if (r322) goto b41; else goto b42;
b21:;
r236 = s2;
r238 = VAL(&str43);
r241 = s16;
r242 = VAL(&str92);
r243 = qore_text_part((const void *)(r236), 1LL, (const void *)(r238), 0LL, r241, STR(r242));
r244 = ((qore_heap **)(s17 + 0))[0];
qore_heap_drop(r244);
((qore_heap **)(s17 + 0))[0] = ((qore_heap *)0);
((qore_heap **)(s17 + 0))[0] = r243;
r247 = ((qore_heap **)(s17 + 0))[0];
r248 = list_len(r247->len);
r250 = r248 == 0LL;
if (r250) goto b22; else goto b23;
b22:;
r252 = ((qore_heap **)(s17 + 0))[0];
qore_heap_drop(r252);
((qore_heap **)(s17 + 0))[0] = ((qore_heap *)0);
goto b19;
b23:;
goto b24;
b24:;
r256 = ((qore_heap **)(s8 + 0))[0];
r259 = ((qore_heap **)(s17 + 0))[0];
r261 = VAL(&str94);
r262 = qore_text_find((const void *)(r256), 1LL, (const void *)(r259), 1LL, STR(r261));
s18 = r262;
r265 = s12;
r268 = ((qore_heap **)(s17 + 0))[0];
r270 = VAL(&str95);
r271 = qore_text_contains((const void *)(r265), 1LL, (const void *)(r268), 1LL, STR(r270));
s19 = r271;
r274 = s18;
r276 = r274 < 0LL;
s48 = r276;
if (r276) goto b26; else goto b27;
b25:;
goto b24;
b26:;
r278 = s19;
r279 = r278 ^ 1;
s48 = r279;
goto b27;
b27:;
r280 = s48;
if (r280) goto b28; else goto b29;
b28:;
s15 = 0LL;
r284 = ((qore_heap **)(s17 + 0))[0];
qore_heap_drop(r284);
((qore_heap **)(s17 + 0))[0] = ((qore_heap *)0);
goto b20;
b29:;
goto b30;
b30:;
r287 = s14;
r289 = r287 < 0LL;
if (r289) goto b32; else goto b33;
b31:;
goto b30;
b32:;
r291 = s18;
s14 = r291;
goto b34;
b33:;
goto b34;
b34:;
r294 = s19;
if (r294) goto b35; else goto b36;
b35:;
r297 = s13;
CHECK(__builtin_add_overflow(r297, 60LL, &r298), 0, &str99);
s13 = r298;
goto b37;
b36:;
goto b37;
b37:;
r302 = f7(VAL(s8 + 0), VAL(s17 + 0));
s20 = r302;
r305 = s20;
r307 = r305 > 20LL;
if (r307) goto b38; else goto b39;
b38:;
s49 = 20LL;
goto b40;
b39:;
r310 = s20;
s49 = r310;
goto b40;
b40:;
r311 = s49;
r313 = s13;
CHECK(__builtin_add_overflow(r313, r311, &r314), 0, &str101);
s13 = r314;
r316 = ((qore_heap **)(s17 + 0))[0];
qore_heap_drop(r316);
((qore_heap **)(s17 + 0))[0] = ((qore_heap *)0);
goto b19;
b41:;
r323 = VAL(&str102);
r326 = s4;
(s50 + 0)[0] = r326;
r329 = s13;
(s50 + 1)[0] = r329;
r332 = s14;
(s50 + 2)[0] = r332;
{ word at = push_index_local((&s3), STR(r323));
__builtin_memmove(element((&s3)->data, at, 3), (s50 + 0), 24);
(&s3)->len = (size_t)at + 1; }
goto b43;
b42:;
goto b43;
b43:;
r336 = s12;
qore_heap_drop(r336);
s12 = ((qore_heap *)0);
r339 = ((qore_heap **)(s8 + 0))[0];
qore_heap_drop(r339);
((qore_heap **)(s8 + 0))[0] = ((qore_heap *)0);
r342 = s5;
qore_heap_drop(r342);
s5 = ((qore_heap *)0);
goto b5;
b44:;
r357 = s22;
r359 = s0;
r360 = r357 < r359;
s51 = r360;
if (r360) goto b45; else goto b46;
b45:;
r362 = s22;
r365 = list_len((&s3)->len);
r366 = r362 < r365;
s51 = r366;
goto b46;
b46:;
r367 = s51;
if (r367) goto b47; else goto b48;
b47:;
s23 = (-1LL);
s24 = 0LL;
r374 = list_len((&s3)->len);
fast0 = 1LL >= 1 && s24 < r374 && r374 <= INT64_MAX - 1LL;
if (fast0) { word first = s24, last = r374 - 1; fast0 &= (uword)first < s3.len; fast0 &= (uword)last < s3.len; }

goto b49;
b48:;
r699 = VAL(&str142);
r700 = VAL(&str143);
r702 = s21;
append_str(r702, STR(r700), STR(r699));
r704 = s21;
s21 = ((qore_heap *)0);
s42 = r704;
r707 = s21;
qore_heap_drop(r707);
s21 = ((qore_heap *)0);
drop_local((&s3));
s3 = (qore_heap){.width = 0};
r713 = s2;
qore_heap_drop(r713);
s2 = ((qore_heap *)0);
r716 = s1;
qore_heap_drop(r716);
s1 = ((qore_heap *)0);
r718 = s42;
return r718;
b49:;
r375 = s24;
r376 = r375 < r374;
if (r376) goto b52; else goto b51;
b50:;
r413 = s24;
CHECK(__builtin_add_overflow(r413, 1LL, &r415), 0, &str107);
s24 = r415;
goto b49;
b51:;
r418 = s23;
r419 = VAL(&str112);
check_index((&s3)->len, r418, STR(r419));
r422 = element((&s3)->data, r418, 3);
__builtin_memmove((s25 + 0), r422, 24);
r425 = s23;
r426 = VAL(&str113);
check_index((&s3)->len, r425, STR(r426));
r429 = element((&s3)->data, r425, 3);
r430 = r429 + 1;
r430[0] = (-1LL);
r433 = (s25 + 0)[0];
r434 = f4(r433);
r435 = s26;
qore_heap_drop(r435);
s26 = ((qore_heap *)0);
s26 = r434;
r442 = VAL(&str114);
r443 = VAL(&str26);
r444 = qore_text_new(STR(r443), STR(r442));
r445 = s27;
qore_heap_drop(r445);
s27 = ((qore_heap *)0);
s27 = r444;
r447 = VAL(&str115);
r449 = s26;
r451 = s27;
qore_text_append_text(r451, r449, STR(r447));
r453 = s27;
s27 = ((qore_heap *)0);
s54 = r453;
r456 = s27;
qore_heap_drop(r456);
s27 = ((qore_heap *)0);
r458 = s54;
r459 = s28;
qore_heap_drop(r459);
s28 = ((qore_heap *)0);
s28 = r458;
r462 = s28;
r464 = VAL(&str116);
r465 = qore_db_get((const void *)(r462), 1LL, STR(r464));
s53 = r465;
r467 = s28;
qore_heap_drop(r467);
s28 = ((qore_heap *)0);
r469 = s53;
r470 = ((qore_heap **)(s29 + 0))[0];
qore_heap_drop(r470);
((qore_heap **)(s29 + 0))[0] = ((qore_heap *)0);
((qore_heap **)(s29 + 0))[0] = r469;
r474 = ((qore_heap **)(s29 + 0))[0];
r478 = VAL(&str117);
r479 = qore_text_slice((const void *)(r474), 1LL, 0LL, 0LL, STR(r478));
r480 = s30;
qore_heap_drop(r480);
s30 = ((qore_heap *)0);
s30 = r479;
r484 = (s25 + 2)[0];
r486 = r484 >= 0LL;
if (r486) goto b62; else goto b63;
b52:;
r378 = s24;
r379 = VAL(&str108);
if (!fast0) check_index((&s3)->len, r378, STR(r379));
r382 = element((&s3)->data, r378, 3);
r383 = r382 + 1;
r384 = r383[0];
r386 = r384 < 0LL;
if (r386) goto b53; else goto b54;
b53:;
goto b50;
b54:;
goto b55;
b55:;
r389 = s23;
r391 = r389 < 0LL;
s52 = r391;
if (r391) goto b57; else goto b58;
b56:;
goto b55;
b57:;
r409 = s52;
if (r409) goto b59; else goto b60;
b58:;
r393 = s24;
r394 = VAL(&str110);
if (!fast0) check_index((&s3)->len, r393, STR(r394));
r397 = element((&s3)->data, r393, 3);
r398 = r397 + 1;
r399 = r398[0];
r401 = s23;
r402 = VAL(&str111);
check_index((&s3)->len, r401, STR(r402));
r405 = element((&s3)->data, r401, 3);
r406 = r405 + 1;
r407 = r406[0];
r408 = r399 > r407;
s52 = r408;
goto b57;
b59:;
r411 = s24;
s23 = r411;
goto b61;
b60:;
goto b61;
b61:;
goto b50;
b62:;
r492 = (s25 + 2)[0];
r494 = r492 > 40LL;
if (r494) goto b65; else goto b66;
b63:;
goto b64;
b64:;
r538 = s22;
r540 = r538 > 0LL;
if (r540) goto b71; else goto b72;
b65:;
r497 = (s25 + 2)[0];
CHECK(__builtin_sub_overflow(r497, 40LL, &r499), 0, &str120);
s55 = r499;
goto b67;
b66:;
s55 = 0LL;
goto b67;
b67:;
r501 = s55;
r502 = f1(VAL(s29 + 0), r501);
s31 = r502;
r506 = (s25 + 2)[0];
CHECK(__builtin_add_overflow(r506, 120LL, &r508), 0, &str121);
s32 = r508;
r513 = s32;
r515 = ((qore_heap **)(s29 + 0))[0];
r516 = list_len(r515->len);
r517 = r513 < r516;
if (r517) goto b68; else goto b69;
b68:;
r519 = s32;
s56 = r519;
goto b70;
b69:;
r521 = ((qore_heap **)(s29 + 0))[0];
r522 = list_len(r521->len);
s56 = r522;
goto b70;
b70:;
r523 = s56;
r524 = f1(VAL(s29 + 0), r523);
s33 = r524;
r526 = ((qore_heap **)(s29 + 0))[0];
r529 = s31;
r531 = s33;
r532 = VAL(&str123);
r533 = qore_text_slice((const void *)(r526), 1LL, r529, r531, STR(r532));
r535 = s30;
qore_heap_drop(r535);
s30 = ((qore_heap *)0);
s30 = r533;
goto b64;
b71:;
r541 = VAL(&str125);
r542 = VAL(&str126);
r544 = s21;
append_str(r544, STR(r542), STR(r541));
goto b73;
b72:;
goto b73;
b73:;
r552 = VAL(&str127);
r553 = VAL(&str18);
r554 = qore_text_new(STR(r553), STR(r552));
r555 = s34;
qore_heap_drop(r555);
s34 = ((qore_heap *)0);
s34 = r554;
r557 = VAL(&str128);
r559 = s26;
r561 = s34;
qore_text_append_text(r561, r559, STR(r557));
r563 = s34;
s34 = ((qore_heap *)0);
s59 = r563;
r566 = s34;
qore_heap_drop(r566);
s34 = ((qore_heap *)0);
r568 = s59;
r569 = s35;
qore_heap_drop(r569);
s35 = ((qore_heap *)0);
s35 = r568;
r572 = s35;
r574 = VAL(&str129);
r575 = qore_db_get((const void *)(r572), 1LL, STR(r574));
s58 = r575;
r577 = s35;
qore_heap_drop(r577);
s35 = ((qore_heap *)0);
r579 = s58;
r580 = s36;
qore_heap_drop(r580);
s36 = ((qore_heap *)0);
s36 = r579;
r587 = VAL(&str130);
r588 = VAL(&str22);
r589 = qore_text_new(STR(r588), STR(r587));
r590 = s37;
qore_heap_drop(r590);
s37 = ((qore_heap *)0);
s37 = r589;
r592 = VAL(&str131);
r594 = s26;
r596 = s37;
qore_text_append_text(r596, r594, STR(r592));
r598 = s37;
s37 = ((qore_heap *)0);
s61 = r598;
r601 = s37;
qore_heap_drop(r601);
s37 = ((qore_heap *)0);
r603 = s61;
r604 = s38;
qore_heap_drop(r604);
s38 = ((qore_heap *)0);
s38 = r603;
r607 = s38;
r609 = VAL(&str132);
r610 = qore_db_get((const void *)(r607), 1LL, STR(r609));
s60 = r610;
r612 = s38;
qore_heap_drop(r612);
s38 = ((qore_heap *)0);
r614 = s60;
r615 = s39;
qore_heap_drop(r615);
s39 = ((qore_heap *)0);
s39 = r614;
r618 = VAL(&str133);
r619 = VAL(&str134);
r620 = qore_text_new(STR(r619), STR(r618));
r621 = s40;
qore_heap_drop(r621);
s40 = ((qore_heap *)0);
s40 = r620;
r624 = s26;
r627 = s40;
r628 = VAL(&str135);
qore__json_text((const void *)(r624), 1LL, r627, STR(r628));
r629 = VAL(&str133);
r630 = VAL(&str136);
r632 = s40;
append_str(r632, STR(r630), STR(r629));
r634 = s36;
r637 = s40;
r638 = VAL(&str129);
qore__json_text((const void *)(r634), 1LL, r637, STR(r638));
r639 = VAL(&str133);
r640 = VAL(&str137);
r642 = s40;
append_str(r642, STR(r640), STR(r639));
r644 = s39;
r647 = s40;
r648 = VAL(&str132);
qore__json_text((const void *)(r644), 1LL, r647, STR(r648));
r649 = VAL(&str133);
r650 = VAL(&str138);
r652 = s40;
append_str(r652, STR(r650), STR(r649));
r654 = s30;
r657 = s40;
r658 = VAL(&str139);
qore__json_text((const void *)(r654), 1LL, r657, STR(r658));
r659 = VAL(&str133);
r660 = VAL(&str140);
r662 = s40;
append_str(r662, STR(r660), STR(r659));
r664 = s40;
s40 = ((qore_heap *)0);
s57 = r664;
r667 = s40;
qore_heap_drop(r667);
s40 = ((qore_heap *)0);
r670 = s39;
qore_heap_drop(r670);
s39 = ((qore_heap *)0);
r673 = s36;
qore_heap_drop(r673);
s36 = ((qore_heap *)0);
r675 = s57;
r676 = s41;
qore_heap_drop(r676);
s41 = ((qore_heap *)0);
s41 = r675;
r678 = VAL(&str133);
r680 = s41;
r682 = s21;
qore_text_append_text(r682, r680, STR(r678));
r684 = s41;
qore_heap_drop(r684);
s41 = ((qore_heap *)0);
r688 = s22;
CHECK(__builtin_add_overflow(r688, 1LL, &r689), 0, &str141);
s22 = r689;
r691 = s30;
qore_heap_drop(r691);
s30 = ((qore_heap *)0);
r694 = ((qore_heap **)(s29 + 0))[0];
qore_heap_drop(r694);
((qore_heap **)(s29 + 0))[0] = ((qore_heap *)0);
r697 = s26;
qore_heap_drop(r697);
s26 = ((qore_heap *)0);
goto b44;
}
static qore_heap * f9(void) {
word r22;
word r23;
qore_heap * r24;
qore_heap * r25;
word r29;
word r30;
word r31;
word r32;
word r35;
qore_heap * r36;
qore_heap * r37;
qore_heap * r40;
word r41;
word r43;
qore_heap * r45;
qore_heap * r48;
word r49;
word r51;
word r52;
word r53;
qore_heap * r55;
word r63;
word r64;
qore_heap * r65;
qore_heap * r66;
word r68;
qore_heap * r70;
qore_heap * r72;
qore_heap * r74;
qore_heap * r77;
qore_heap * r79;
qore_heap * r80;
qore_heap * r83;
word r85;
qore_heap * r86;
qore_heap * r88;
qore_heap * r90;
qore_heap * r91;
word r98;
word r99;
qore_heap * r100;
qore_heap * r101;
word r103;
qore_heap * r105;
qore_heap * r107;
qore_heap * r109;
qore_heap * r112;
qore_heap * r114;
qore_heap * r115;
qore_heap * r118;
word r120;
qore_heap * r121;
qore_heap * r123;
qore_heap * r125;
qore_heap * r126;
word r129;
word r130;
qore_heap * r131;
qore_heap * r132;
qore_heap * r135;
qore_heap * r138;
word r139;
word r140;
word r141;
qore_heap * r143;
qore_heap * r145;
qore_heap * r148;
word r149;
word r150;
word r151;
qore_heap * r153;
qore_heap * r155;
qore_heap * r158;
word r159;
word r160;
word r161;
qore_heap * r163;
qore_heap * r165;
qore_heap * r168;
qore_heap * r171;
qore_heap * r174;
qore_heap * r176;
qore_heap * r177;
word r179;
qore_heap * r181;
qore_heap * r183;
qore_heap * r185;
qore_heap * r188;
word r190;
word r192;
word r193;
word r194;
qore_heap * r196;
qore_heap * r198;
qore_heap * r201;
qore_heap * r203;
qore_heap * s0;
word s1;
qore_heap * s2;
qore_heap * s3;
qore_heap * s4;
qore_heap * s5;
qore_heap * s6;
qore_heap * s7;
qore_heap * s8;
qore_heap * s9;
qore_heap * s10;
qore_heap * s11;
qore_heap * s12;
qore_heap * s13;
qore_heap * s14;
qore_heap * s15;
qore_heap * s16;
goto b0;
b0:;
s0 = ((qore_heap *)0);
s2 = ((qore_heap *)0);
s3 = ((qore_heap *)0);
s4 = ((qore_heap *)0);
s5 = ((qore_heap *)0);
s6 = ((qore_heap *)0);
s7 = ((qore_heap *)0);
s8 = ((qore_heap *)0);
s9 = ((qore_heap *)0);
s10 = ((qore_heap *)0);
r22 = VAL(&str144);
r23 = VAL(&str104);
r24 = qore_text_new(STR(r23), STR(r22));
r25 = s0;
qore_heap_drop(r25);
s0 = ((qore_heap *)0);
s0 = r24;
s1 = 0LL;
r29 = VAL(&str145);
r30 = qore_db_len(STR(r29));
goto b1;
b1:;
r31 = s1;
r32 = r31 < r30;
if (r32) goto b4; else goto b3;
b2:;
r190 = s1;
CHECK(__builtin_add_overflow(r190, 1LL, &r192), 0, &str146);
s1 = r192;
goto b1;
b3:;
r193 = VAL(&str158);
r194 = VAL(&str143);
r196 = s0;
append_str(r196, STR(r194), STR(r193));
r198 = s0;
s0 = ((qore_heap *)0);
s11 = r198;
r201 = s0;
qore_heap_drop(r201);
s0 = ((qore_heap *)0);
r203 = s11;
return r203;
b4:;
r35 = s1;
r36 = f4(r35);
r37 = s2;
qore_heap_drop(r37);
s2 = ((qore_heap *)0);
s2 = r36;
r40 = s2;
r41 = list_len(r40->len);
r43 = r41 == 0LL;
if (r43) goto b5; else goto b6;
b5:;
r45 = s2;
qore_heap_drop(r45);
s2 = ((qore_heap *)0);
goto b2;
b6:;
goto b7;
b7:;
r48 = s0;
r49 = list_len(r48->len);
r51 = r49 > 1LL;
if (r51) goto b9; else goto b10;
b8:;
goto b7;
b9:;
r52 = VAL(&str149);
r53 = VAL(&str126);
r55 = s0;
append_str(r55, STR(r53), STR(r52));
goto b11;
b10:;
goto b11;
b11:;
r63 = VAL(&str150);
r64 = VAL(&str18);
r65 = qore_text_new(STR(r64), STR(r63));
r66 = s3;
qore_heap_drop(r66);
s3 = ((qore_heap *)0);
s3 = r65;
r68 = VAL(&str151);
r70 = s2;
r72 = s3;
qore_text_append_text(r72, r70, STR(r68));
r74 = s3;
s3 = ((qore_heap *)0);
s14 = r74;
r77 = s3;
qore_heap_drop(r77);
s3 = ((qore_heap *)0);
r79 = s14;
r80 = s4;
qore_heap_drop(r80);
s4 = ((qore_heap *)0);
s4 = r79;
r83 = s4;
r85 = VAL(&str152);
r86 = qore_db_get((const void *)(r83), 1LL, STR(r85));
s13 = r86;
r88 = s4;
qore_heap_drop(r88);
s4 = ((qore_heap *)0);
r90 = s13;
r91 = s5;
qore_heap_drop(r91);
s5 = ((qore_heap *)0);
s5 = r90;
r98 = VAL(&str153);
r99 = VAL(&str22);
r100 = qore_text_new(STR(r99), STR(r98));
r101 = s6;
qore_heap_drop(r101);
s6 = ((qore_heap *)0);
s6 = r100;
r103 = VAL(&str154);
r105 = s2;
r107 = s6;
qore_text_append_text(r107, r105, STR(r103));
r109 = s6;
s6 = ((qore_heap *)0);
s16 = r109;
r112 = s6;
qore_heap_drop(r112);
s6 = ((qore_heap *)0);
r114 = s16;
r115 = s7;
qore_heap_drop(r115);
s7 = ((qore_heap *)0);
s7 = r114;
r118 = s7;
r120 = VAL(&str155);
r121 = qore_db_get((const void *)(r118), 1LL, STR(r120));
s15 = r121;
r123 = s7;
qore_heap_drop(r123);
s7 = ((qore_heap *)0);
r125 = s15;
r126 = s8;
qore_heap_drop(r126);
s8 = ((qore_heap *)0);
s8 = r125;
r129 = VAL(&str156);
r130 = VAL(&str134);
r131 = qore_text_new(STR(r130), STR(r129));
r132 = s9;
qore_heap_drop(r132);
s9 = ((qore_heap *)0);
s9 = r131;
r135 = s2;
r138 = s9;
r139 = VAL(&str157);
qore__json_text((const void *)(r135), 1LL, r138, STR(r139));
r140 = VAL(&str156);
r141 = VAL(&str136);
r143 = s9;
append_str(r143, STR(r141), STR(r140));
r145 = s5;
r148 = s9;
r149 = VAL(&str152);
qore__json_text((const void *)(r145), 1LL, r148, STR(r149));
r150 = VAL(&str156);
r151 = VAL(&str137);
r153 = s9;
append_str(r153, STR(r151), STR(r150));
r155 = s8;
r158 = s9;
r159 = VAL(&str155);
qore__json_text((const void *)(r155), 1LL, r158, STR(r159));
r160 = VAL(&str156);
r161 = VAL(&str140);
r163 = s9;
append_str(r163, STR(r161), STR(r160));
r165 = s9;
s9 = ((qore_heap *)0);
s12 = r165;
r168 = s9;
qore_heap_drop(r168);
s9 = ((qore_heap *)0);
r171 = s8;
qore_heap_drop(r171);
s8 = ((qore_heap *)0);
r174 = s5;
qore_heap_drop(r174);
s5 = ((qore_heap *)0);
r176 = s12;
r177 = s10;
qore_heap_drop(r177);
s10 = ((qore_heap *)0);
s10 = r176;
r179 = VAL(&str156);
r181 = s10;
r183 = s0;
qore_text_append_text(r183, r181, STR(r179));
r185 = s10;
qore_heap_drop(r185);
s10 = ((qore_heap *)0);
r188 = s2;
qore_heap_drop(r188);
s2 = ((qore_heap *)0);
goto b2;
}
static void f10(void) {
word r84;
qore_heap * r85;
qore_heap * r86;
word r89;
word r90;
qore_heap * r91;
qore_heap * r92;
word r94;
word r95;
word r96;
word r98;
qore_heap * r99;
qore_heap * r100;
qore_heap * r103;
word r105;
word r106;
word r107;
qore_heap * r109;
qore_heap * r112;
qore_heap * r115;
qore_heap * r118;
qore_heap * r122;
word r124;
word r127;
word r128;
qore_heap * r131;
word r133;
word r135;
qore_heap * r136;
qore_heap * r137;
qore_heap * r141;
word r143;
word r145;
qore_heap * r146;
qore_heap * r147;
word r150;
word r151;
qore_heap * r152;
qore_heap * r153;
word r157;
word r158;
qore_heap * r160;
word r161;
word r164;
qore_heap * r165;
qore_heap * r166;
word r169;
word r170;
qore_heap * r171;
qore_heap * r172;
word r174;
qore_heap * r177;
word r178;
word r179;
word r180;
qore_heap * r182;
word r183;
qore_heap * r186;
word r187;
word r188;
qore_heap * r190;
qore_heap * r192;
qore_heap * r195;
word r196;
word r197;
word r198;
qore_heap * r200;
qore_heap * r202;
qore_heap * r205;
qore_heap * r208;
qore_heap * r210;
qore_heap * r212;
word r214;
word r215;
qore_heap * r217;
word r218;
word r220;
word r223;
word r224;
qore_heap * r225;
qore_heap * r226;
word r228;
qore_heap * r230;
qore_heap * r232;
word r233;
word r234;
qore_heap * r236;
word r237;
qore_heap * r239;
qore_heap * r241;
qore_heap * r243;
qore_heap * r246;
qore_heap * r248;
qore_heap * r250;
qore_heap * r253;
word r255;
word r256;
word r259;
word r263;
word r264;
word r266;
word r268;
word r269;
qore_heap * r270;
qore_heap * r271;
word r273;
word r275;
qore_heap * r277;
qore_heap * r279;
qore_heap * r282;
qore_heap * r284;
qore_heap * r286;
qore_heap * r291;
word r292;
word r294;
word r297;
word r298;
qore_heap * r300;
word r301;
qore_heap * r302;
qore_heap * r304;
word r306;
word r307;
qore_heap * r309;
word r310;
qore_heap * r314;
word r316;
word r318;
qore_heap * r319;
qore_heap * r321;
word r323;
word r326;
word r327;
qore_heap * r328;
qore_heap * r329;
qore_heap * r332;
word r334;
word r335;
qore_heap * r337;
word r338;
qore_heap * r341;
word r343;
qore_heap * r344;
qore_heap * r345;
qore_heap * r350;
word r352;
word r354;
word r355;
word r356;
word r357;
qore_heap * r360;
word r362;
word r365;
word r366;
qore_heap * r367;
qore_heap * r368;
qore_heap * r372;
word r374;
word r376;
word r377;
qore_heap * r379;
word r381;
word r383;
word r384;
word r385;
word r390;
word r391;
qore_heap * r392;
qore_heap * r393;
word r395;
qore_heap * r397;
qore_heap * r399;
word r400;
word r401;
qore_heap * r403;
word r404;
qore_heap * r406;
qore_heap * r408;
qore_heap * r410;
qore_heap * r413;
qore_heap * r415;
qore_heap * r416;
qore_heap * r419;
word r421;
word r422;
qore_heap * r424;
word r426;
qore_heap * r428;
word r430;
word r432;
qore_heap * r434;
word r437;
word r438;
word r441;
word r442;
qore_heap * r444;
word r445;
qore_heap * r448;
word r450;
word r452;
qore_heap * r453;
qore_heap * r454;
qore_heap * r458;
word r460;
word r462;
qore_heap * r463;
qore_heap * r464;
qore_heap * r468;
word r470;
word r472;
qore_heap * r473;
qore_heap * r474;
word r479;
word r480;
qore_heap * r481;
qore_heap * r482;
qore_heap * r485;
qore_heap * r488;
word r489;
word r490;
word r491;
qore_heap * r493;
qore_heap * r495;
qore_heap * r498;
word r499;
word r500;
word r501;
qore_heap * r503;
qore_heap * r505;
qore_heap * r508;
word r509;
word r510;
word r511;
qore_heap * r513;
qore_heap * r515;
qore_heap * r518;
qore_heap * r520;
qore_heap * r521;
word r526;
word r527;
qore_heap * r528;
qore_heap * r529;
word r531;
qore_heap * r533;
qore_heap * r535;
word r536;
word r537;
qore_heap * r539;
word r540;
qore_heap * r542;
qore_heap * r544;
word r545;
word r546;
qore_heap * r548;
qore_heap * r550;
qore_heap * r553;
qore_heap * r555;
qore_heap * r556;
word r563;
word r564;
qore_heap * r565;
qore_heap * r566;
word r568;
qore_heap * r570;
qore_heap * r572;
word r573;
word r574;
qore_heap * r576;
qore_heap * r578;
qore_heap * r581;
qore_heap * r583;
qore_heap * r584;
qore_heap * r590;
word r592;
word r594;
qore_heap * r595;
qore_heap * r596;
word r599;
word r600;
qore_heap * r601;
qore_heap * r602;
word r604;
qore_heap * r606;
qore_heap * r608;
word r609;
word r610;
qore_heap * r612;
word r613;
qore_heap * r615;
qore_heap * r617;
qore_heap * r619;
qore_heap * r622;
qore_heap * r625;
qore_heap * r627;
qore_heap * r628;
qore_heap * r631;
qore_heap * r634;
word r636;
word r637;
qore_heap * r639;
qore_heap * r642;
word r644;
word r649;
word r650;
qore_heap * r651;
qore_heap * r652;
word r654;
qore_heap * r656;
qore_heap * r658;
word r659;
word r660;
qore_heap * r662;
qore_heap * r664;
qore_heap * r667;
qore_heap * r669;
qore_heap * r670;
qore_heap * r673;
qore_heap * r676;
word r678;
word r679;
qore_heap * r681;
word r683;
word r684;
word r687;
qore_heap * r693;
qore_heap * r696;
qore_heap * r699;
qore_heap * r702;
qore_heap * r705;
word r707;
word r708;
qore_heap * r710;
word r711;
word r715;
word r716;
qore_heap * r717;
qore_heap * r718;
word r720;
qore_heap * r722;
qore_heap * r724;
word r725;
word r726;
qore_heap * r728;
word r729;
qore_heap * r731;
qore_heap * r733;
word r734;
word r735;
qore_heap * r737;
qore_heap * r739;
qore_heap * r742;
qore_heap * r744;
qore_heap * r745;
qore_heap * r748;
word r750;
word r751;
qore_heap * r756;
word r758;
qore_heap * r759;
qore_heap * r760;
qore_heap * r763;
word r765;
word r768;
qore_heap * r769;
qore_heap * r771;
qore_heap * r773;
qore_heap * r774;
qore_heap * r777;
word r779;
word r780;
qore_heap * r782;
qore_heap * r785;
qore_heap * r788;
qore_heap * r791;
word r793;
word r794;
qore_heap * r796;
word r797;
word r802;
word r803;
qore_heap * r804;
qore_heap * r805;
word r807;
qore_heap * r809;
qore_heap * r811;
word r812;
word r813;
qore_heap * r815;
word r816;
qore_heap * r818;
qore_heap * r820;
word r821;
word r822;
qore_heap * r824;
qore_heap * r826;
qore_heap * r829;
qore_heap * r831;
qore_heap * r832;
qore_heap * r835;
word r837;
word r838;
qore_heap * r840;
word r842;
word r844;
word r845;
qore_heap * r847;
word r848;
word r852;
word r853;
qore_heap * r854;
qore_heap * r855;
word r857;
qore_heap * r859;
qore_heap * r861;
word r862;
word r863;
qore_heap * r865;
word r866;
qore_heap * r868;
qore_heap * r870;
word r871;
word r872;
qore_heap * r874;
qore_heap * r876;
qore_heap * r879;
qore_heap * r881;
qore_heap * r882;
qore_heap * r885;
word r887;
word r889;
word r890;
qore_heap * r894;
word r896;
word r898;
qore_heap * r899;
qore_heap * r900;
qore_heap * r903;
qore_heap * r906;
word r908;
word r909;
qore_heap * r911;
word r913;
qore_heap * r916;
word r918;
word r919;
qore_heap * r923;
word r925;
qore_heap * r926;
qore_heap * r927;
word r930;
word r931;
qore_heap * r932;
qore_heap * r933;
qore_heap * r936;
qore_heap * r939;
word r940;
word r941;
word r942;
qore_heap * r944;
qore_heap * r946;
qore_heap * r949;
qore_heap * r952;
qore_heap * r954;
qore_heap * r956;
qore_heap * r959;
word r967;
word r969;
word r970;
qore_heap * r971;
qore_heap * r972;
word r974;
word r976;
qore_heap * r978;
word r979;
word r980;
qore_heap * r982;
word r983;
word r985;
qore_heap * r987;
word r988;
word r989;
qore_heap * r991;
word r992;
qore_heap * r994;
qore_heap * r996;
word r997;
word r998;
qore_heap * r1000;
qore_heap * r1002;
qore_heap * r1005;
qore_heap * r1007;
qore_heap * r1008;
qore_heap * r1011;
qore_heap * r1014;
qore_heap * r1017;
qore_heap * r1020;
qore_heap * r1023;
qore_heap * r1026;
qore_heap * r1029;
qore_heap * r1032;
qore_heap * s0;
word s1[1];
qore_heap * s2;
word s3;
qore_heap * s4;
word s5[1];
qore_heap * s6;
word s7;
qore_heap * s8;
qore_heap * s9;
qore_heap * s10;
word s11;
qore_heap * s12;
qore_heap * s13;
word s14;
qore_heap * s15;
qore_heap * s16;
qore_heap * s17;
word s18[1];
word s19[1];
word s20[1];
qore_heap * s21;
qore_heap * s22;
qore_heap * s23;
qore_heap * s24;
qore_heap * s25;
qore_heap * s26;
qore_heap * s27;
qore_heap * s28;
qore_heap * s29;
qore_heap * s30;
qore_heap * s31;
qore_heap * s32;
qore_heap * s33;
qore_heap * s34;
qore_heap * s35;
qore_heap * s36;
qore_heap * s37;
qore_heap * s38;
qore_heap * s39;
qore_heap * s40;
qore_heap * s41;
qore_heap * s42;
word s43;
qore_heap * s44;
qore_heap * s45;
qore_heap * s46;
qore_heap * s47;
qore_heap * s48;
word s49[1];
word s50;
word s51;
qore_heap * s52;
qore_heap * s53;
qore_heap * s54;
word s55;
word s56;
qore_heap * s57;
qore_heap * s58;
word s59;
qore_heap * s60;
qore_heap * s61;
qore_heap * s62;
word s63;
qore_heap * s64;
qore_heap * s65;
word s66;
qore_heap * s67;
qore_heap * s68;
goto b0;
b0:;
s0 = ((qore_heap *)0);
((qore_heap **)(s1 + 0))[0] = ((qore_heap *)0);
s2 = ((qore_heap *)0);
s4 = ((qore_heap *)0);
((qore_heap **)(s5 + 0))[0] = ((qore_heap *)0);
s6 = ((qore_heap *)0);
s8 = ((qore_heap *)0);
s9 = ((qore_heap *)0);
s10 = ((qore_heap *)0);
s12 = ((qore_heap *)0);
s13 = ((qore_heap *)0);
s15 = ((qore_heap *)0);
s16 = ((qore_heap *)0);
s17 = ((qore_heap *)0);
((qore_heap **)(s18 + 0))[0] = ((qore_heap *)0);
((qore_heap **)(s19 + 0))[0] = ((qore_heap *)0);
((qore_heap **)(s20 + 0))[0] = ((qore_heap *)0);
s21 = ((qore_heap *)0);
s22 = ((qore_heap *)0);
s23 = ((qore_heap *)0);
s24 = ((qore_heap *)0);
s25 = ((qore_heap *)0);
s26 = ((qore_heap *)0);
s27 = ((qore_heap *)0);
s28 = ((qore_heap *)0);
s29 = ((qore_heap *)0);
s30 = ((qore_heap *)0);
s31 = ((qore_heap *)0);
s32 = ((qore_heap *)0);
s33 = ((qore_heap *)0);
s34 = ((qore_heap *)0);
s35 = ((qore_heap *)0);
s36 = ((qore_heap *)0);
s37 = ((qore_heap *)0);
s38 = ((qore_heap *)0);
s39 = ((qore_heap *)0);
s40 = ((qore_heap *)0);
s41 = ((qore_heap *)0);
s42 = ((qore_heap *)0);
s44 = ((qore_heap *)0);
s45 = ((qore_heap *)0);
r84 = VAL(&str159);
r85 = qore_env_arg(0LL, STR(r84));
r86 = s0;
qore_heap_drop(r86);
s0 = ((qore_heap *)0);
s0 = r85;
r89 = VAL(&str160);
r90 = VAL(&str41);
r91 = qore_text_new(STR(r90), STR(r89));
r92 = ((qore_heap **)(s1 + 0))[0];
qore_heap_drop(r92);
((qore_heap **)(s1 + 0))[0] = ((qore_heap *)0);
((qore_heap **)(s1 + 0))[0] = r91;
goto b1;
b1:;
r94 = VAL(&str161);
r95 = qore_input_ended(STR(r94));
r96 = r95 ^ 1;
if (r96) goto b2; else goto b3;
b2:;
r98 = VAL(&str163);
r99 = qore_input_line(STR(r98));
r100 = s2;
qore_heap_drop(r100);
s2 = ((qore_heap *)0);
s2 = r99;
r103 = s2;
r105 = VAL(&str164);
r106 = qore_text_is_json((const void *)(r103), 1LL, STR(r105));
r107 = r106 ^ 1;
if (r107) goto b4; else goto b5;
b3:;
r1029 = ((qore_heap **)(s1 + 0))[0];
qore_heap_drop(r1029);
((qore_heap **)(s1 + 0))[0] = ((qore_heap *)0);
r1032 = s0;
qore_heap_drop(r1032);
s0 = ((qore_heap *)0);
return;
b4:;
r109 = s6;
qore_heap_drop(r109);
s6 = ((qore_heap *)0);
r112 = ((qore_heap **)(s5 + 0))[0];
qore_heap_drop(r112);
((qore_heap **)(s5 + 0))[0] = ((qore_heap *)0);
r115 = s4;
qore_heap_drop(r115);
s4 = ((qore_heap *)0);
r118 = s2;
qore_heap_drop(r118);
s2 = ((qore_heap *)0);
goto b1;
b5:;
goto b6;
b6:;
r122 = s2;
r124 = VAL(&str166);
r127 = VAL(&str167);
r128 = qore_text_json_int((const void *)(r122), 1LL, (const void *)(r124), 0LL, 0LL, STR(r127));
s3 = r128;
r131 = s2;
r133 = VAL(&str168);
r135 = VAL(&str169);
r136 = qore_text_json_get((const void *)(r131), 1LL, (const void *)(r133), 0LL, STR(r135));
r137 = s4;
qore_heap_drop(r137);
s4 = ((qore_heap *)0);
s4 = r136;
r141 = s2;
r143 = VAL(&str170);
r145 = VAL(&str171);
r146 = qore_text_json_get((const void *)(r141), 1LL, (const void *)(r143), 0LL, STR(r145));
r147 = ((qore_heap **)(s5 + 0))[0];
qore_heap_drop(r147);
((qore_heap **)(s5 + 0))[0] = ((qore_heap *)0);
((qore_heap **)(s5 + 0))[0] = r146;
r150 = VAL(&str172);
r151 = VAL(&str173);
r152 = qore_text_new(STR(r151), STR(r150));
r153 = s6;
qore_heap_drop(r153);
s6 = ((qore_heap *)0);
s6 = r152;
s7 = 1LL;
r157 = VAL(&str174);
r158 = VAL(&str175);
r160 = s4;
r161 = qore_text_eq(r160, STR(r158));
if (r161) goto b8; else goto b9;
b7:;
goto b6;
b8:;
r164 = VAL(&str176);
r165 = qore_env_os(STR(r164));
r166 = s8;
qore_heap_drop(r166);
s8 = ((qore_heap *)0);
s8 = r165;
r169 = VAL(&str177);
r170 = VAL(&str178);
r171 = qore_text_new(STR(r170), STR(r169));
r172 = s9;
qore_heap_drop(r172);
s9 = ((qore_heap *)0);
s9 = r171;
r174 = VAL(&str179);
r177 = s9;
r178 = VAL(&str180);
qore__json_text((const void *)(r174), 0LL, r177, STR(r178));
r179 = VAL(&str177);
r180 = VAL(&str181);
r182 = s9;
append_str(r182, STR(r180), STR(r179));
r183 = VAL(&str182);
r186 = s9;
qore_text_append_int(r186, 1LL, STR(r183));
r187 = VAL(&str177);
r188 = VAL(&str183);
r190 = s9;
append_str(r190, STR(r188), STR(r187));
r192 = s8;
r195 = s9;
r196 = VAL(&str176);
qore__json_text((const void *)(r192), 1LL, r195, STR(r196));
r197 = VAL(&str177);
r198 = VAL(&str140);
r200 = s9;
append_str(r200, STR(r198), STR(r197));
r202 = s9;
s9 = ((qore_heap *)0);
s46 = r202;
r205 = s9;
qore_heap_drop(r205);
s9 = ((qore_heap *)0);
r208 = s8;
qore_heap_drop(r208);
s8 = ((qore_heap *)0);
r210 = s46;
r212 = s6;
qore_heap_drop(r212);
s6 = ((qore_heap *)0);
s6 = r210;
goto b10;
b9:;
r214 = VAL(&str184);
r215 = VAL(&str185);
r217 = s4;
r218 = qore_text_eq(r217, STR(r215));
if (r218) goto b11; else goto b12;
b10:;
r967 = s7;
s43 = r967;
r969 = VAL(&str265);
r970 = VAL(&str266);
r971 = qore_text_new(STR(r970), STR(r969));
r972 = s44;
qore_heap_drop(r972);
s44 = ((qore_heap *)0);
s44 = r971;
r974 = VAL(&str267);
r976 = s3;
r978 = s44;
qore_text_append_int(r978, r976, STR(r974));
r979 = VAL(&str265);
r980 = VAL(&str268);
r982 = s44;
append_str(r982, STR(r980), STR(r979));
r983 = VAL(&str269);
r985 = s43;
r987 = s44;
qore_text_append_bool(r987, r985, STR(r983));
r988 = VAL(&str265);
r989 = VAL(&str270);
r991 = s44;
append_str(r991, STR(r989), STR(r988));
r992 = VAL(&str271);
r994 = s6;
r996 = s44;
qore_text_append_text(r996, r994, STR(r992));
r997 = VAL(&str265);
r998 = VAL(&str140);
r1000 = s44;
append_str(r1000, STR(r998), STR(r997));
r1002 = s44;
s44 = ((qore_heap *)0);
s68 = r1002;
r1005 = s44;
qore_heap_drop(r1005);
s44 = ((qore_heap *)0);
r1007 = s68;
r1008 = s45;
qore_heap_drop(r1008);
s45 = ((qore_heap *)0);
s45 = r1007;
r1011 = s45;
qore_print_text(r1011, 1LL);
r1014 = s45;
qore_heap_drop(r1014);
s45 = ((qore_heap *)0);
r1017 = s6;
qore_heap_drop(r1017);
s6 = ((qore_heap *)0);
r1020 = ((qore_heap **)(s5 + 0))[0];
qore_heap_drop(r1020);
((qore_heap **)(s5 + 0))[0] = ((qore_heap *)0);
r1023 = s4;
qore_heap_drop(r1023);
s4 = ((qore_heap *)0);
r1026 = s2;
qore_heap_drop(r1026);
s2 = ((qore_heap *)0);
goto b1;
b11:;
r220 = f0(VAL(s5 + 0));
if (r220) goto b14; else goto b15;
b12:;
r291 = ((qore_heap **)(s1 + 0))[0];
r292 = list_len(r291->len);
r294 = r292 == 0LL;
if (r294) goto b20; else goto b21;
b13:;
goto b10;
b14:;
f5();
r223 = VAL(&str186);
r224 = VAL(&str41);
r225 = qore_text_new(STR(r224), STR(r223));
r226 = s10;
qore_heap_drop(r226);
s10 = ((qore_heap *)0);
s10 = r225;
r228 = VAL(&str187);
r230 = s0;
r232 = s10;
qore_text_append_text(r232, r230, STR(r228));
r233 = VAL(&str186);
r234 = VAL(&str62);
r236 = s10;
append_str(r236, STR(r234), STR(r233));
r237 = VAL(&str188);
r239 = ((qore_heap **)(s5 + 0))[0];
r241 = s10;
qore_text_append_text(r241, r239, STR(r237));
r243 = s10;
s10 = ((qore_heap *)0);
s47 = r243;
r246 = s10;
qore_heap_drop(r246);
s10 = ((qore_heap *)0);
r248 = s47;
r250 = ((qore_heap **)(s1 + 0))[0];
qore_heap_drop(r250);
((qore_heap **)(s1 + 0))[0] = ((qore_heap *)0);
((qore_heap **)(s1 + 0))[0] = r248;
r253 = ((qore_heap **)(s1 + 0))[0];
r255 = VAL(&str189);
r256 = qore_file_make_folder((const void *)(r253), 1LL, STR(r255));
s7 = r256;
r259 = s7;
if (r259) goto b17; else goto b18;
b15:;
s7 = 0LL;
goto b16;
b16:;
goto b13;
b17:;
f6(VAL(s1 + 0));
goto b19;
b18:;
goto b19;
b19:;
r263 = VAL(&str190);
r264 = qore_db_len(STR(r263));
r266 = divide(r264, 4LL, &str190);
s11 = r266;
r268 = VAL(&str191);
r269 = VAL(&str41);
r270 = qore_text_new(STR(r269), STR(r268));
r271 = s12;
qore_heap_drop(r271);
s12 = ((qore_heap *)0);
s12 = r270;
r273 = VAL(&str190);
r275 = s11;
r277 = s12;
qore_text_append_int(r277, r275, STR(r273));
r279 = s12;
s12 = ((qore_heap *)0);
s48 = r279;
r282 = s12;
qore_heap_drop(r282);
s12 = ((qore_heap *)0);
r284 = s48;
r286 = s6;
qore_heap_drop(r286);
s6 = ((qore_heap *)0);
s6 = r284;
goto b16;
b20:;
s7 = 0LL;
goto b22;
b21:;
r297 = VAL(&str193);
r298 = VAL(&str194);
r300 = s4;
r301 = qore_text_eq(r300, STR(r298));
if (r301) goto b23; else goto b24;
b22:;
goto b13;
b23:;
r302 = f9();
r304 = s6;
qore_heap_drop(r304);
s6 = ((qore_heap *)0);
s6 = r302;
goto b25;
b24:;
r306 = VAL(&str195);
r307 = VAL(&str196);
r309 = s4;
r310 = qore_text_eq(r309, STR(r307));
if (r310) goto b26; else goto b27;
b25:;
goto b22;
b26:;
((qore_heap **)(s49 + 0))[0] = ((qore_heap *)0);
r314 = s2;
r316 = VAL(&str197);
r318 = VAL(&str198);
r319 = qore_text_json_get((const void *)(r314), 1LL, (const void *)(r316), 0LL, STR(r318));
((qore_heap **)(s49 + 0))[0] = r319;
r321 = s2;
r323 = VAL(&str199);
r326 = VAL(&str200);
r327 = qore_text_json_int((const void *)(r321), 1LL, (const void *)(r323), 0LL, 20LL, STR(r326));
r328 = f8(VAL(s49 + 0), r327);
r329 = ((qore_heap **)(s49 + 0))[0];
qore_heap_drop(r329);
((qore_heap **)(s49 + 0))[0] = ((qore_heap *)0);
r332 = s6;
qore_heap_drop(r332);
s6 = ((qore_heap *)0);
s6 = r328;
goto b28;
b27:;
r334 = VAL(&str201);
r335 = VAL(&str202);
r337 = s4;
r338 = qore_text_eq(r337, STR(r335));
if (r338) goto b29; else goto b30;
b28:;
goto b25;
b29:;
r341 = ((qore_heap **)(s1 + 0))[0];
r343 = VAL(&str203);
r344 = qore_file_list((const void *)(r341), 1LL, STR(r343));
r345 = s13;
qore_heap_drop(r345);
s13 = ((qore_heap *)0);
s13 = r344;
s14 = 0LL;
r350 = s13;
r352 = VAL(&str54);
r354 = VAL(&str204);
r355 = qore_text_parts((const void *)(r350), 1LL, (const void *)(r352), 0LL, STR(r354));
goto b32;
b30:;
r437 = f0(VAL(s5 + 0));
r438 = r437 ^ 1;
if (r438) goto b41; else goto b42;
b31:;
goto b28;
b32:;
r356 = s14;
r357 = r356 < r355;
if (r357) goto b35; else goto b34;
b33:;
r430 = s14;
CHECK(__builtin_add_overflow(r430, 1LL, &r432), 0, &str205);
s14 = r432;
goto b32;
b34:;
f5();
r434 = s13;
qore_heap_drop(r434);
s13 = ((qore_heap *)0);
goto b31;
b35:;
r360 = s13;
r362 = VAL(&str54);
r365 = s14;
r366 = VAL(&str205);
r367 = qore_text_part((const void *)(r360), 1LL, (const void *)(r362), 0LL, r365, STR(r366));
r368 = s15;
qore_heap_drop(r368);
s15 = ((qore_heap *)0);
s15 = r367;
r372 = s15;
r374 = VAL(&str57);
r376 = VAL(&str206);
r377 = qore_text_ends_with((const void *)(r372), 1LL, (const void *)(r374), 0LL, STR(r376));
s50 = r377;
if (r377) goto b36; else goto b37;
b36:;
r385 = s50;
if (r385) goto b38; else goto b39;
b37:;
r379 = s15;
r381 = VAL(&str207);
r383 = VAL(&str208);
r384 = qore_text_ends_with((const void *)(r379), 1LL, (const void *)(r381), 0LL, STR(r383));
s50 = r384;
goto b36;
b38:;
r390 = VAL(&str209);
r391 = VAL(&str41);
r392 = qore_text_new(STR(r391), STR(r390));
r393 = s16;
qore_heap_drop(r393);
s16 = ((qore_heap *)0);
s16 = r392;
r395 = VAL(&str210);
r397 = ((qore_heap **)(s1 + 0))[0];
r399 = s16;
qore_text_append_text(r399, r397, STR(r395));
r400 = VAL(&str209);
r401 = VAL(&str62);
r403 = s16;
append_str(r403, STR(r401), STR(r400));
r404 = VAL(&str211);
r406 = s15;
r408 = s16;
qore_text_append_text(r408, r406, STR(r404));
r410 = s16;
s16 = ((qore_heap *)0);
s52 = r410;
r413 = s16;
qore_heap_drop(r413);
s16 = ((qore_heap *)0);
r415 = s52;
r416 = s17;
qore_heap_drop(r416);
s17 = ((qore_heap *)0);
s17 = r415;
r419 = s17;
r421 = VAL(&str212);
r422 = qore_file_remove((const void *)(r419), 1LL, STR(r421));
s51 = r422;
r424 = s17;
qore_heap_drop(r424);
s17 = ((qore_heap *)0);
r426 = s51;
goto b40;
b39:;
goto b40;
b40:;
r428 = s15;
qore_heap_drop(r428);
s15 = ((qore_heap *)0);
goto b33;
b41:;
s7 = 0LL;
goto b43;
b42:;
r441 = VAL(&str214);
r442 = VAL(&str215);
r444 = s4;
r445 = qore_text_eq(r444, STR(r442));
if (r445) goto b44; else goto b45;
b43:;
goto b31;
b44:;
r448 = s2;
r450 = VAL(&str34);
r452 = VAL(&str216);
r453 = qore_text_json_get((const void *)(r448), 1LL, (const void *)(r450), 0LL, STR(r452));
r454 = ((qore_heap **)(s18 + 0))[0];
qore_heap_drop(r454);
((qore_heap **)(s18 + 0))[0] = ((qore_heap *)0);
((qore_heap **)(s18 + 0))[0] = r453;
r458 = s2;
r460 = VAL(&str35);
r462 = VAL(&str217);
r463 = qore_text_json_get((const void *)(r458), 1LL, (const void *)(r460), 0LL, STR(r462));
r464 = ((qore_heap **)(s19 + 0))[0];
qore_heap_drop(r464);
((qore_heap **)(s19 + 0))[0] = ((qore_heap *)0);
((qore_heap **)(s19 + 0))[0] = r463;
r468 = s2;
r470 = VAL(&str36);
r472 = VAL(&str218);
r473 = qore_text_json_get((const void *)(r468), 1LL, (const void *)(r470), 0LL, STR(r472));
r474 = ((qore_heap **)(s20 + 0))[0];
qore_heap_drop(r474);
((qore_heap **)(s20 + 0))[0] = ((qore_heap *)0);
((qore_heap **)(s20 + 0))[0] = r473;
r479 = VAL(&str219);
r480 = VAL(&str220);
r481 = qore_text_new(STR(r480), STR(r479));
r482 = s21;
qore_heap_drop(r482);
s21 = ((qore_heap *)0);
s21 = r481;
r485 = ((qore_heap **)(s18 + 0))[0];
r488 = s21;
r489 = VAL(&str221);
qore__json_text((const void *)(r485), 1LL, r488, STR(r489));
r490 = VAL(&str219);
r491 = VAL(&str137);
r493 = s21;
append_str(r493, STR(r491), STR(r490));
r495 = ((qore_heap **)(s19 + 0))[0];
r498 = s21;
r499 = VAL(&str222);
qore__json_text((const void *)(r495), 1LL, r498, STR(r499));
r500 = VAL(&str219);
r501 = VAL(&str223);
r503 = s21;
append_str(r503, STR(r501), STR(r500));
r505 = ((qore_heap **)(s20 + 0))[0];
r508 = s21;
r509 = VAL(&str224);
qore__json_text((const void *)(r505), 1LL, r508, STR(r509));
r510 = VAL(&str219);
r511 = VAL(&str140);
r513 = s21;
append_str(r513, STR(r511), STR(r510));
r515 = s21;
s21 = ((qore_heap *)0);
s53 = r515;
r518 = s21;
qore_heap_drop(r518);
s21 = ((qore_heap *)0);
r520 = s53;
r521 = s22;
qore_heap_drop(r521);
s22 = ((qore_heap *)0);
s22 = r520;
r526 = VAL(&str225);
r527 = VAL(&str41);
r528 = qore_text_new(STR(r527), STR(r526));
r529 = s23;
qore_heap_drop(r529);
s23 = ((qore_heap *)0);
s23 = r528;
r531 = VAL(&str226);
r533 = ((qore_heap **)(s1 + 0))[0];
r535 = s23;
qore_text_append_text(r535, r533, STR(r531));
r536 = VAL(&str225);
r537 = VAL(&str62);
r539 = s23;
append_str(r539, STR(r537), STR(r536));
r540 = VAL(&str227);
r542 = ((qore_heap **)(s5 + 0))[0];
r544 = s23;
qore_text_append_text(r544, r542, STR(r540));
r545 = VAL(&str225);
r546 = VAL(&str57);
r548 = s23;
append_str(r548, STR(r546), STR(r545));
r550 = s23;
s23 = ((qore_heap *)0);
s54 = r550;
r553 = s23;
qore_heap_drop(r553);
s23 = ((qore_heap *)0);
r555 = s54;
r556 = s24;
qore_heap_drop(r556);
s24 = ((qore_heap *)0);
s24 = r555;
r563 = VAL(&str228);
r564 = VAL(&str41);
r565 = qore_text_new(STR(r564), STR(r563));
r566 = s25;
qore_heap_drop(r566);
s25 = ((qore_heap *)0);
s25 = r565;
r568 = VAL(&str229);
r570 = s24;
r572 = s25;
qore_text_append_text(r572, r570, STR(r568));
r573 = VAL(&str228);
r574 = VAL(&str230);
r576 = s25;
append_str(r576, STR(r574), STR(r573));
r578 = s25;
s25 = ((qore_heap *)0);
s57 = r578;
r581 = s25;
qore_heap_drop(r581);
s25 = ((qore_heap *)0);
r583 = s57;
r584 = s26;
qore_heap_drop(r584);
s26 = ((qore_heap *)0);
s26 = r583;
r590 = s2;
r592 = VAL(&str231);
r594 = VAL(&str232);
r595 = qore_text_json_get((const void *)(r590), 1LL, (const void *)(r592), 0LL, STR(r594));
r596 = s27;
qore_heap_drop(r596);
s27 = ((qore_heap *)0);
s27 = r595;
r599 = VAL(&str233);
r600 = VAL(&str41);
r601 = qore_text_new(STR(r600), STR(r599));
r602 = s28;
qore_heap_drop(r602);
s28 = ((qore_heap *)0);
s28 = r601;
r604 = VAL(&str234);
r606 = s22;
r608 = s28;
qore_text_append_text(r608, r606, STR(r604));
r609 = VAL(&str233);
r610 = VAL(&str54);
r612 = s28;
append_str(r612, STR(r610), STR(r609));
r613 = VAL(&str232);
r615 = s27;
r617 = s28;
qore_text_append_text(r617, r615, STR(r613));
r619 = s28;
s28 = ((qore_heap *)0);
s58 = r619;
r622 = s28;
qore_heap_drop(r622);
s28 = ((qore_heap *)0);
r625 = s27;
qore_heap_drop(r625);
s27 = ((qore_heap *)0);
r627 = s58;
r628 = s29;
qore_heap_drop(r628);
s29 = ((qore_heap *)0);
s29 = r627;
r631 = s26;
r634 = s29;
r636 = VAL(&str235);
r637 = qore_file_write((const void *)(r631), 1LL, (const void *)(r634), 1LL, STR(r636));
s56 = r637;
r639 = s29;
qore_heap_drop(r639);
s29 = ((qore_heap *)0);
r642 = s26;
qore_heap_drop(r642);
s26 = ((qore_heap *)0);
r644 = s56;
s55 = r644;
if (r644) goto b47; else goto b48;
b45:;
r707 = VAL(&str239);
r708 = VAL(&str231);
r710 = s4;
r711 = qore_text_eq(r710, STR(r708));
if (r711) goto b52; else goto b53;
b46:;
goto b43;
b47:;
r649 = VAL(&str236);
r650 = VAL(&str41);
r651 = qore_text_new(STR(r650), STR(r649));
r652 = s30;
qore_heap_drop(r652);
s30 = ((qore_heap *)0);
s30 = r651;
r654 = VAL(&str237);
r656 = s24;
r658 = s30;
qore_text_append_text(r658, r656, STR(r654));
r659 = VAL(&str236);
r660 = VAL(&str230);
r662 = s30;
append_str(r662, STR(r660), STR(r659));
r664 = s30;
s30 = ((qore_heap *)0);
s60 = r664;
r667 = s30;
qore_heap_drop(r667);
s30 = ((qore_heap *)0);
r669 = s60;
r670 = s31;
qore_heap_drop(r670);
s31 = ((qore_heap *)0);
s31 = r669;
r673 = s31;
r676 = s24;
r678 = VAL(&str238);
r679 = qore_file_move((const void *)(r673), 1LL, (const void *)(r676), 1LL, STR(r678));
s59 = r679;
r681 = s31;
qore_heap_drop(r681);
s31 = ((qore_heap *)0);
r683 = s59;
s55 = r683;
goto b48;
b48:;
r684 = s55;
s7 = r684;
r687 = s7;
if (r687) goto b49; else goto b50;
b49:;
f2(VAL(s5 + 0), VAL(s18 + 0), VAL(s19 + 0), VAL(s20 + 0));
goto b51;
b50:;
goto b51;
b51:;
r693 = s24;
qore_heap_drop(r693);
s24 = ((qore_heap *)0);
r696 = s22;
qore_heap_drop(r696);
s22 = ((qore_heap *)0);
r699 = ((qore_heap **)(s20 + 0))[0];
qore_heap_drop(r699);
((qore_heap **)(s20 + 0))[0] = ((qore_heap *)0);
r702 = ((qore_heap **)(s19 + 0))[0];
qore_heap_drop(r702);
((qore_heap **)(s19 + 0))[0] = ((qore_heap *)0);
r705 = ((qore_heap **)(s18 + 0))[0];
qore_heap_drop(r705);
((qore_heap **)(s18 + 0))[0] = ((qore_heap *)0);
goto b46;
b52:;
r715 = VAL(&str240);
r716 = VAL(&str41);
r717 = qore_text_new(STR(r716), STR(r715));
r718 = s32;
qore_heap_drop(r718);
s32 = ((qore_heap *)0);
s32 = r717;
r720 = VAL(&str241);
r722 = ((qore_heap **)(s1 + 0))[0];
r724 = s32;
qore_text_append_text(r724, r722, STR(r720));
r725 = VAL(&str240);
r726 = VAL(&str62);
r728 = s32;
append_str(r728, STR(r726), STR(r725));
r729 = VAL(&str242);
r731 = ((qore_heap **)(s5 + 0))[0];
r733 = s32;
qore_text_append_text(r733, r731, STR(r729));
r734 = VAL(&str240);
r735 = VAL(&str57);
r737 = s32;
append_str(r737, STR(r735), STR(r734));
r739 = s32;
s32 = ((qore_heap *)0);
s61 = r739;
r742 = s32;
qore_heap_drop(r742);
s32 = ((qore_heap *)0);
r744 = s61;
r745 = s33;
qore_heap_drop(r745);
s33 = ((qore_heap *)0);
s33 = r744;
r748 = s33;
r750 = VAL(&str243);
r751 = qore_file_exists((const void *)(r748), 1LL, STR(r750));
if (r751) goto b55; else goto b56;
b53:;
r793 = VAL(&str246);
r794 = VAL(&str247);
r796 = s4;
r797 = qore_text_eq(r796, STR(r794));
if (r797) goto b61; else goto b62;
b54:;
goto b46;
b55:;
r756 = s33;
r758 = VAL(&str244);
r759 = qore_file_read((const void *)(r756), 1LL, STR(r758));
r760 = s34;
qore_heap_drop(r760);
s34 = ((qore_heap *)0);
s34 = r759;
r763 = s34;
r765 = VAL(&str54);
r768 = VAL(&str244);
r769 = qore_text_part((const void *)(r763), 1LL, (const void *)(r765), 0LL, 1LL, STR(r768));
s62 = r769;
r771 = s34;
qore_heap_drop(r771);
s34 = ((qore_heap *)0);
r773 = s62;
r774 = s35;
qore_heap_drop(r774);
s35 = ((qore_heap *)0);
s35 = r773;
r777 = s35;
r779 = VAL(&str245);
r780 = qore_text_is_json((const void *)(r777), 1LL, STR(r779));
if (r780) goto b58; else goto b59;
b56:;
goto b57;
b57:;
r791 = s33;
qore_heap_drop(r791);
s33 = ((qore_heap *)0);
goto b54;
b58:;
r782 = s35;
s35 = ((qore_heap *)0);
r785 = s6;
qore_heap_drop(r785);
s6 = ((qore_heap *)0);
s6 = r782;
goto b60;
b59:;
goto b60;
b60:;
r788 = s35;
qore_heap_drop(r788);
s35 = ((qore_heap *)0);
goto b57;
b61:;
r802 = VAL(&str248);
r803 = VAL(&str41);
r804 = qore_text_new(STR(r803), STR(r802));
r805 = s36;
qore_heap_drop(r805);
s36 = ((qore_heap *)0);
s36 = r804;
r807 = VAL(&str249);
r809 = ((qore_heap **)(s1 + 0))[0];
r811 = s36;
qore_text_append_text(r811, r809, STR(r807));
r812 = VAL(&str248);
r813 = VAL(&str62);
r815 = s36;
append_str(r815, STR(r813), STR(r812));
r816 = VAL(&str250);
r818 = ((qore_heap **)(s5 + 0))[0];
r820 = s36;
qore_text_append_text(r820, r818, STR(r816));
r821 = VAL(&str248);
r822 = VAL(&str57);
r824 = s36;
append_str(r824, STR(r822), STR(r821));
r826 = s36;
s36 = ((qore_heap *)0);
s64 = r826;
r829 = s36;
qore_heap_drop(r829);
s36 = ((qore_heap *)0);
r831 = s64;
r832 = s37;
qore_heap_drop(r832);
s37 = ((qore_heap *)0);
s37 = r831;
r835 = s37;
r837 = VAL(&str251);
r838 = qore_file_remove((const void *)(r835), 1LL, STR(r837));
s63 = r838;
r840 = s37;
qore_heap_drop(r840);
s37 = ((qore_heap *)0);
r842 = s63;
f3(VAL(s5 + 0));
goto b63;
b62:;
r844 = VAL(&str252);
r845 = VAL(&str253);
r847 = s4;
r848 = qore_text_eq(r847, STR(r845));
if (r848) goto b64; else goto b65;
b63:;
goto b54;
b64:;
r852 = VAL(&str254);
r853 = VAL(&str41);
r854 = qore_text_new(STR(r853), STR(r852));
r855 = s38;
qore_heap_drop(r855);
s38 = ((qore_heap *)0);
s38 = r854;
r857 = VAL(&str255);
r859 = ((qore_heap **)(s1 + 0))[0];
r861 = s38;
qore_text_append_text(r861, r859, STR(r857));
r862 = VAL(&str254);
r863 = VAL(&str62);
r865 = s38;
append_str(r865, STR(r863), STR(r862));
r866 = VAL(&str256);
r868 = ((qore_heap **)(s5 + 0))[0];
r870 = s38;
qore_text_append_text(r870, r868, STR(r866));
r871 = VAL(&str254);
r872 = VAL(&str207);
r874 = s38;
append_str(r874, STR(r872), STR(r871));
r876 = s38;
s38 = ((qore_heap *)0);
s65 = r876;
r879 = s38;
qore_heap_drop(r879);
s38 = ((qore_heap *)0);
r881 = s65;
r882 = s39;
qore_heap_drop(r882);
s39 = ((qore_heap *)0);
s39 = r881;
r885 = s2;
r887 = VAL(&str257);
r889 = VAL(&str258);
r890 = qore_text_json_has((const void *)(r885), 1LL, (const void *)(r887), 0LL, STR(r889));
if (r890) goto b67; else goto b68;
b65:;
s7 = 0LL;
goto b66;
b66:;
goto b63;
b67:;
r894 = s2;
r896 = VAL(&str257);
r898 = VAL(&str259);
r899 = qore_text_json_get((const void *)(r894), 1LL, (const void *)(r896), 0LL, STR(r898));
r900 = s40;
qore_heap_drop(r900);
s40 = ((qore_heap *)0);
s40 = r899;
r903 = s39;
r906 = s40;
r908 = VAL(&str260);
r909 = qore_file_write((const void *)(r903), 1LL, (const void *)(r906), 1LL, STR(r908));
s66 = r909;
r911 = s40;
qore_heap_drop(r911);
s40 = ((qore_heap *)0);
r913 = s66;
s7 = r913;
goto b69;
b68:;
r916 = s39;
r918 = VAL(&str261);
r919 = qore_file_exists((const void *)(r916), 1LL, STR(r918));
if (r919) goto b70; else goto b71;
b69:;
r959 = s39;
qore_heap_drop(r959);
s39 = ((qore_heap *)0);
goto b66;
b70:;
r923 = s39;
r925 = VAL(&str262);
r926 = qore_file_read((const void *)(r923), 1LL, STR(r925));
r927 = s41;
qore_heap_drop(r927);
s41 = ((qore_heap *)0);
s41 = r926;
r930 = VAL(&str263);
r931 = VAL(&str264);
r932 = qore_text_new(STR(r931), STR(r930));
r933 = s42;
qore_heap_drop(r933);
s42 = ((qore_heap *)0);
s42 = r932;
r936 = s41;
r939 = s42;
r940 = VAL(&str262);
qore__json_text((const void *)(r936), 1LL, r939, STR(r940));
r941 = VAL(&str263);
r942 = VAL(&str140);
r944 = s42;
append_str(r944, STR(r942), STR(r941));
r946 = s42;
s42 = ((qore_heap *)0);
s67 = r946;
r949 = s42;
qore_heap_drop(r949);
s42 = ((qore_heap *)0);
r952 = s41;
qore_heap_drop(r952);
s41 = ((qore_heap *)0);
r954 = s67;
r956 = s6;
qore_heap_drop(r956);
s6 = ((qore_heap *)0);
s6 = r954;
goto b72;
b71:;
goto b72;
b72:;
goto b69;
}
int64_t qore_main(void) { f10(); return 0; }
