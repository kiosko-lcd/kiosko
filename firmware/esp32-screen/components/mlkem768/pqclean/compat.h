// Kiosko's stand-in for PQClean's common/compat.h: the two macros its ML-KEM-768 "clean"
// code uses, without upstream's x86 AVX type shims (which include glibc's <features.h>,
// not there on ESP-IDF's newlib). Same definitions as upstream for GCC and Clang.
#ifndef PQCLEAN_COMMON_COMPAT_H
#define PQCLEAN_COMMON_COMPAT_H

#define PQCLEAN_VLA(__t, __x, __s) __t __x[__s]

// Keeps the compiler from turning a 0/1 value into a branch (verify.c's constant-time cmov).
#if defined(__GNUC__) || defined(__clang__)
#define PQCLEAN_PREVENT_BRANCH_HACK(b) __asm__("" : "+r"(b) : /* no inputs */);
#else
#define PQCLEAN_PREVENT_BRANCH_HACK(b)
#endif

#endif
