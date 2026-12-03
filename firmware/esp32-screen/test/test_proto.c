// Host test of main/ks_proto.c against the vectors Kiosko's driver writes (vectors.h): the
// crypto, and the PATCH reader.
// Run with ./test/run.sh (builds against ESP-IDF's own mbedTLS, in the same Docker image).
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../main/ks_proto.h"
#include "vectors.h"

static int fails;
#define CHECK(c, what) do { if (!(c)) { printf("FAIL: %s\n", what); fails++; } else printf("ok   %s\n", what); } while (0)

void ks_random(void *out, size_t len)
{
    FILE *f = fopen("/dev/urandom", "rb");
    if (!f || fread(out, 1, len, f) != len) abort();
    fclose(f);
}

static void hx(const char *h, uint8_t *o, size_t n) { if (ks_hex_decode(h, o, n)) { printf("bad hex\n"); exit(2); } }

// A vector's bytes, on the heap (the caller frees them).
static uint8_t *bytes_of(const char *h, size_t *n)
{
    *n = strlen(h) / 2;
    uint8_t *b = malloc(*n ? *n : 1);
    hx(h, b, *n);
    return b;
}

// What ks_patch_* read, written as patchDump in vectors.ts writes it; -1 if it does not read.
static int patch_dump(const uint8_t *b, size_t n, char *out, size_t max)
{
    ks_patch_t pt;
    if (ks_patch_open(&pt, b, n)) return -1;
    size_t k = snprintf(out, max, "n=%lu %ux%u reset=%d", (unsigned long)pt.n, pt.width, pt.height, pt.reset);
    for (int s = 0; s < pt.steps; s++) {
        uint64_t at;
        uint8_t parts;
        if (ks_patch_step(&pt, &at, &parts)) return -1;
        k += snprintf(out + k, max - k, "|at=%llu:", (unsigned long long)at);
        for (int i = 0; i < parts; i++) {
            ks_part_t p;
            char h[2 * 32 + 1];
            if (ks_patch_part(&pt, &p) || p.len > 32) return -1;
            ks_hex_encode(p.data, p.len, h);
            k += snprintf(out + k, max - k, "%s%u,%u,%ux%u=%s", i ? "," : "", p.x, p.y, p.w, p.h, h);
        }
    }
    return pt.off == n ? 0 : -1;
}

static void test_patch(void)
{
    size_t n;
    char dump[512];
    uint8_t *b = bytes_of(V_PATCH, &n);
    CHECK(patch_dump(b, n, dump, sizeof(dump)) == 0 && !strcmp(dump, V_PATCH_READ), "PATCH: read as Kiosko reads it");
    if (strcmp(dump, V_PATCH_READ)) printf("     got  %s\n     want %s\n", dump, V_PATCH_READ);
    // Cut anywhere, it doesn't read.
    int cut = 0;
    for (size_t i = 0; i < n; i++) cut += patch_dump(b, i, dump, sizeof(dump)) == 0;
    CHECK(cut == 0, "PATCH: cut short anywhere, refused");
    free(b);

    b = bytes_of(V_PATCH_ONE, &n);
    ks_patch_t pt;
    CHECK(ks_patch_open(&pt, b, n) == 0 && pt.n == 7 && !pt.reset && pt.steps == 1, "PATCH: the one to break reads");
    free(b);
    const struct { const char *hex, *what; } bad[] = {
        { V_PATCH_BAD_SHORT, "PATCH: a byte short, refused" },
        { V_PATCH_BAD_LONG, "PATCH: a byte left over, refused" },
        { V_PATCH_BAD_OUTSIDE, "PATCH: a part 1 px outside the picture, refused" },
        { V_PATCH_BAD_EMPTY_PART, "PATCH: a part 0 px high, refused" },
        { V_PATCH_BAD_HUGE_LEN, "PATCH: a part's length past the end, refused" },
        { V_PATCH_BAD_NO_STEPS, "PATCH: no steps, refused" },
        { V_PATCH_BAD_NO_WIDTH, "PATCH: a picture 0 px wide, refused" },
        { V_PATCH_BAD_HEAD, "PATCH: shorter than its head, refused" },
    };
    for (size_t i = 0; i < sizeof(bad) / sizeof(bad[0]); i++) {
        b = bytes_of(bad[i].hex, &n);
        CHECK(ks_patch_open(&pt, b, n) != 0, bad[i].what);
        free(b);
    }

    // When a step shows: at its time, but at once for 0, a time gone by, or one too far ahead.
    CHECK(ks_patch_due(0, 1000, 900) == 1000, "step at 0: at once");
    CHECK(ks_patch_due(950, 1000, 900) == 1000 && ks_patch_due(1000, 1000, 900) == 1000, "step whose time has gone by: at once");
    CHECK(ks_patch_due(1200, 1000, 900) == 1200, "step ahead: at its time");
    CHECK(ks_patch_due(900 + KS_PATCH_AHEAD_MS, 1000, 900) == 900 + KS_PATCH_AHEAD_MS, "step 5 s after the PATCH came: at its time");
    CHECK(ks_patch_due(900 + KS_PATCH_AHEAD_MS + 1, 1000, 900) == 1000 && ks_patch_due(UINT64_MAX, 1000, 900) == 1000,
          "step further ahead: at once");
}

// Protocol 2: the pairing (SPAKE2 with ML-KEM-768) and a session, against Kiosko's vectors.
static void test_v2(void)
{
    uint8_t w[32], want[65], X[65], Y[65], cA[32], cB[32], key[32], y[32], m[32], ss[32];
    size_t n;
    ks_spake_w(V_UID, V_CODE, w);
    hx(V_V2_W, want, 32);
    CHECK(!memcmp(w, want, 32), "v2: w from the code");

    // ML-KEM-768 to Kiosko's key, with Kiosko's message m: PQClean against @noble/post-quantum.
    uint8_t *ek = bytes_of(V_V2_EK, &n), *ct = malloc(KS_KEM_CT_LEN), *ctw;
    CHECK(n == KS_KEM_EK_LEN, "v2: Kiosko's ML-KEM key");
    hx(V_V2_KEM_M, m, 32);
    CHECK(ks_kem_encaps(ek, m, ct, ss) == 0, "v2: ML-KEM encapsulation");
    ctw = bytes_of(V_V2_CT, &n);
    CHECK(n == KS_KEM_CT_LEN && !memcmp(ct, ctw, KS_KEM_CT_LEN), "v2: the ML-KEM ciphertext, byte for byte");

    hx(V_Y_SCALAR, y, 32);
    hx(V_V2_X, X, 65);
    CHECK(ks_spake_respond(w, y, X, V_UID, ek, ct, ss, Y, cB, cA, key) == 0, "v2: SPAKE2 respond");
    hx(V_V2_Y, want, 65); CHECK(!memcmp(Y, want, 65), "v2: Y");
    hx(V_V2_CB, want, 32); CHECK(ks_equal(cB, want, 32), "v2: cB");
    hx(V_V2_CA, want, 32); CHECK(ks_equal(cA, want, 32), "v2: cA");
    hx(V_V2_PAIR_KEY, want, 32); CHECK(ks_equal(key, want, 32), "v2: pairing key");

    // A wrong code, another ML-KEM secret, or a point off the curve: nothing agrees.
    uint8_t w2[32], ss2[32];
    ks_spake_w(V_UID, "000000", w2);
    CHECK(ks_spake_respond(w2, NULL, X, V_UID, ek, ct, ss, Y, cB, cA, key) == 0, "v2: respond with a random y");
    hx(V_V2_CA, want, 32); CHECK(!ks_equal(cA, want, 32), "v2: wrong code, other cA");
    memcpy(ss2, ss, 32); ss2[0] ^= 1;
    CHECK(ks_spake_respond(w, y, X, V_UID, ek, ct, ss2, Y, cB, cA, key) == 0 && !ks_equal(cA, want, 32), "v2: another ML-KEM secret, other cA");
    uint8_t badX[65];
    memcpy(badX, X, 65); badX[40] ^= 1;
    CHECK(ks_spake_respond(w, y, badX, V_UID, ek, ct, ss, Y, cB, cA, key) != 0, "v2: a point off the curve is refused");
    // FIPS 203's check of the key: a coefficient of q or more is refused.
    uint8_t *badEk = malloc(KS_KEM_EK_LEN);
    memcpy(badEk, ek, KS_KEM_EK_LEN);
    badEk[0] = 0xff; badEk[1] |= 0x0f;
    CHECK(ks_kem_encaps(badEk, m, ct, ss2) != 0, "v2: a malformed ML-KEM key is refused");
    free(badEk); free(ek); free(ctw);

    // The session: Kiosko's proof over its ML-KEM key, the screen's ciphertext and proof, the keys.
    uint8_t pk[32], nk[32], nd[32], mac[32];
    hx(V_V2_PAIR_KEY, pk, 32); hx(V_V2_NK, nk, 32); hx(V_V2_ND, nd, 32);
    uint8_t *sek = bytes_of(V_V2_SESSION_EK, &n);
    ks_auth_mac2(pk, KS_LABEL2_AUTH_K, nk, nd, V_UID, sek, NULL, mac);
    hx(V_V2_AUTH_K, want, 32); CHECK(ks_equal(mac, want, 32), "v2: Kiosko's auth MAC");
    hx(V_V2_SESSION_M, m, 32);
    CHECK(ks_kem_encaps(sek, m, ct, ss) == 0, "v2: session ML-KEM");
    ctw = bytes_of(V_V2_SESSION_CT, &n);
    CHECK(!memcmp(ct, ctw, KS_KEM_CT_LEN), "v2: the session's ciphertext");
    free(ctw);
    ks_auth_mac2(pk, KS_LABEL2_AUTH_D, nk, nd, V_UID, sek, ct, mac);
    hx(V_V2_AUTH_D, want, 32); CHECK(ks_equal(mac, want, 32), "v2: screen's auth MAC");
    ks_session_t s;
    CHECK(ks_session_init2(&s, pk, ss, nk, nd, sek, ct, true) == 0, "v2: session keys");
    uint8_t *msg = bytes_of(V_V2_K2D_0, &n);
    CHECK(ks_open(&s.rx, msg, msg + 4, n - 4) == 0 && msg[4] == 0x15, "v2: open Kiosko's message");
    free(msg);
    // The pairing key alone (protocol 1's keys, or a wrong ML-KEM secret) doesn't open it.
    ks_session_t s1;
    msg = bytes_of(V_V2_K2D_0, &n);
    ks_session_init(&s1, pk, nk, nd, true);
    CHECK(ks_open(&s1.rx, msg, msg + 4, n - 4) != 0, "v2: the pairing key alone opens nothing");
    free(msg);
    const char *pl = "{\"id\":\"desk\"}";
    uint8_t buf[64], hdr[4], exp[64];
    buf[0] = 0x13;
    memcpy(buf + 1, pl, strlen(pl));
    CHECK(ks_seal(&s.tx, buf, 1 + strlen(pl), hdr) == 0, "v2: seal");
    n = strlen(V_V2_D2K_0) / 2;
    hx(V_V2_D2K_0, exp, n);
    CHECK(!memcmp(hdr, exp, 4) && !memcmp(buf, exp + 4, n - 4), "v2: the screen's sealed message matches");
    free(sek); free(ct);
}

int main(void)
{
    uint8_t want[64];
    test_v2();

    // Protocol 1: sessions only (a key paired before protocol 2), the same as ever.
    uint8_t pk[32], nk[32], nd[32], mac[32];
    hx(V_PAIR_KEY, pk, 32); hx(V_NK, nk, 32); hx(V_ND, nd, 32);
    ks_auth_mac(pk, KS_LABEL_AUTH_K, nk, nd, V_UID, mac);
    hx(V_AUTH_K, want, 32); CHECK(ks_equal(mac, want, 32), "Kiosko's auth MAC");
    ks_auth_mac(pk, KS_LABEL_AUTH_D, nk, nd, V_UID, mac);
    hx(V_AUTH_D, want, 32); CHECK(ks_equal(mac, want, 32), "screen's auth MAC");

    ks_session_t s;
    CHECK(ks_session_init(&s, pk, nk, nd, true) == 0, "session keys");
    const char *msgs[] = { V_K2D_0, V_K2D_1 };
    for (int i = 0; i < 2; i++) {
        size_t n = strlen(msgs[i]) / 2;
        uint8_t *m = malloc(n);
        hx(msgs[i], m, n);
        CHECK(ks_open(&s.rx, m, m + 4, n - 4) == 0, i ? "open Kiosko's 2nd message" : "open Kiosko's 1st message");
        if (i == 0) CHECK(m[4] == 0x15 && !memcmp(m + 5, "{}", 2), "its plaintext");
        if (i == 1) {
            // Replay of the same bytes: the counter moved on, so it must not open.
            uint8_t *again = malloc(n);
            hx(msgs[i], again, n);
            ks_session_t copy = s;
            CHECK(ks_open(&copy.rx, again, again + 4, n - 4) != 0, "a replayed message is refused");
            free(again);
        }
        free(m);
    }
    // What the screen seals must be byte for byte what Kiosko expects.
    const char *pl = "{\"id\":\"desk\"}";
    uint8_t buf[64], hdr[4];
    buf[0] = 0x13;
    memcpy(buf + 1, pl, strlen(pl));
    CHECK(ks_seal(&s.tx, buf, 1 + strlen(pl), hdr) == 0, "seal");
    size_t n = strlen(V_D2K_0) / 2;
    uint8_t exp[64];
    hx(V_D2K_0, exp, n);
    CHECK(!memcmp(hdr, exp, 4) && !memcmp(buf, exp + 4, n - 4), "the screen's sealed message matches");

    test_patch();

    printf(fails ? "\n%d FAILED\n" : "\nall passed\n", fails);
    return fails ? 1 : 0;
}
