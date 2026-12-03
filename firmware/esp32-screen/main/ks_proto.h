// Kiosko remote screen protocol, versions 1 and 2: the crypto, the framing and the
// PATCH message. Protocol 2 adds ML-KEM-768 (FIPS 203) to the pairing and to every
// session, so what is recorded today can't be opened by breaking P-256 later.
//
// Pure C over mbedTLS (no ESP-IDF), so the same file builds on the host and is
// checked there against the vectors the Kiosko driver writes
// (test/vectors.h, from packages/core/src/remote/vectors.ts). The
// protocol itself is described in docs/remote-screen.md; keep both sides in
// lockstep.
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define KS_PROTO        2    // the newest this firmware speaks
#define KS_PROTO_V1     1    // SPAKE2 alone: sessions only, with a key from before protocol 2.
                             // Deprecated: dropped in the first firmware after KS_PROTO_V1_END.
#define KS_PROTO_V1_END "2027-02-03"
#define KS_PORT         7428
#define KS_NONCE_LEN    32
#define KS_KEY_LEN      32
#define KS_TAG_LEN      16
#define KS_POINT_LEN    65   // SEC1 uncompressed P-256 point
#define KS_KEM_EK_LEN   1184 // ML-KEM-768 encapsulation key
#define KS_KEM_CT_LEN   1088 // ML-KEM-768 ciphertext
#define KS_KEM_SS_LEN   32   // ML-KEM-768 shared secret

// Message types. Before the session is up they travel in clear (type byte +
// JSON); after it, sealed (ChaCha20-Poly1305) with the type inside.
enum {
    KS_HELLO        = 0x01, // K->D {"proto":1,"protos":[1,2],"nonce":hex32,"want":"session"|"pair"|"info"}
    KS_INFO         = 0x02, // D->K {"proto","uid","id","model","w","h","rot","fw","paired","pairing","nonce","max","patch"}
    KS_AUTH         = 0x03, // K->D {"mac":hex32,"ek":hex1184} (protocol 1: no "ek")
    KS_AUTH_OK      = 0x04, // D->K {"mac":hex32,"ct":hex1088} (protocol 1: no "ct"); from here on, everything is sealed
    KS_ERROR        = 0x05, // D->K {"code":"...","msg":"..."}; then the device closes
    KS_PAIR_START   = 0x06, // K->D {"name":"..."}
    KS_PAIR_READY   = 0x07, // D->K {"ttl":s}: the code is on the screen
    KS_PAIR_X       = 0x08, // K->D {"X":hex65,"ek":hex1184}
    KS_PAIR_Y       = 0x09, // D->K {"Y":hex65,"ct":hex1088,"c":hex32}
    KS_PAIR_CONFIRM = 0x0A, // K->D {"c":hex32}
    KS_PAIR_OK      = 0x0B, // D->K {}

    KS_FRAME        = 0x10, // K->D u32 BE frame number, JPEG
    KS_ACK          = 0x11, // D->K {"n","ok","rx","dec","draw","err"?}
    KS_SET          = 0x12, // K->D {"rot"?,"id"?,"tz"?,"idle"?,"lang"?}
    KS_STATE        = 0x13, // D->K {"uid","id","model","w","h","rot","fw","last","up","heap","rssi","ip","max","patch"}
    KS_LED          = 0x14, // K->D {"rgb":"rrggbb","blink":ms}
    KS_PING         = 0x15, // either way, {} ; answered with PONG
    KS_PONG         = 0x16,
    KS_UNPAIR       = 0x17, // K->D {} ; the device forgets the key and closes
    KS_OTA_BEGIN    = 0x18, // K->D {"size":n,"sha256":hex32}
    KS_OTA_ACK      = 0x19, // D->K {"off":n} (after BEGIN and after each DATA)
    KS_OTA_DATA     = 0x1A, // K->D raw bytes, in order
    KS_OTA_END      = 0x1B, // K->D {}
    KS_OTA_DONE     = 0x1C, // D->K {"ok":true} ; the device reboots into it
    KS_LOGS         = 0x1D, // K->D {} ; D->K {"text":"..."}
    KS_INPUT        = 0x1E, // reserved for touch screens
    KS_PATCH        = 0x1F, // K->D parts of a frame in steps (below); answered with ACK
    KS_TIME         = 0x20, // K->D {"k":id} ; D->K {"k":id,"d":ms since boot}
};

// PATCH (docs/remote-screen.md, "Frames in parts"), all big-endian:
//   u32 n, u16 width, u16 height, u8 flags (bit 0 RESET), u8 steps (1..255),
//   per step: u32 atHi, u32 atLo (the screen's clock, ms; 0: at once), u8 parts,
//   per part: u16 x, y, w, h, u32 len, then len bytes (a baseline JPEG).
#define KS_PATCH_RESET     1
// A step's time further ahead than this, from when the PATCH came, is taken as "at once": a
// clock Kiosko misjudged must not hold the screen (Kiosko sends steps up to 2 s ahead).
#define KS_PATCH_AHEAD_MS  5000

typedef struct {
    uint32_t n;
    uint16_t width, height;   // the whole picture: every part lies inside it
    bool reset;               // forget the steps still waiting
    uint8_t steps;
    // Where ks_patch_step/ks_patch_part read next.
    const uint8_t *p;
    size_t len, off;
} ks_patch_t;

typedef struct {
    uint16_t x, y, w, h;
    const uint8_t *data;
    uint32_t len;
} ks_part_t;

// Checks the whole payload first: 0 when it is well formed, -1 when it is cut short, has
// bytes left over, no steps, a zero size, or a part that is empty or outside the picture.
int ks_patch_open(ks_patch_t *pt, const uint8_t *p, size_t len);
// Then, in order: each step's head (its time and how many parts), and each of its parts.
int ks_patch_step(ks_patch_t *pt, uint64_t *at, uint8_t *parts);
int ks_patch_part(ks_patch_t *pt, ks_part_t *part);
// When to show a step whose time is `at`, now being `now_ms` and the PATCH having come at
// `came_ms` (all on the screen's clock): `at`, or `now_ms` for 0, a time gone by, or one more
// than KS_PATCH_AHEAD_MS after `came_ms`.
int64_t ks_patch_due(uint64_t at, int64_t now_ms, int64_t came_ms);

typedef struct {
    uint8_t key[KS_KEY_LEN];
    uint64_t seq;   // implicit: never on the wire, so a replayed or reordered message fails its tag
} ks_dir_t;

typedef struct {
    ks_dir_t rx, tx;
} ks_session_t;

// Fills `out` with random bytes (hardware RNG on the device, /dev/urandom on the host).
void ks_random(void *out, size_t len);

int ks_hex_decode(const char *hex, uint8_t *out, size_t len);   // 0 if exactly `len` bytes
void ks_hex_encode(const uint8_t *in, size_t len, char *out);    // out: 2*len+1

// ML-KEM-768 encapsulation to Kiosko's key `ek`: the ciphertext for Kiosko and the secret both
// sides get. `m`: NULL for a random one (the tests pass their own 32 bytes). 0 on success, -1 if
// `ek` is not a valid key (FIPS 203's modulus check). Needs about 13 KB of stack.
int ks_kem_encaps(const uint8_t ek[KS_KEM_EK_LEN], const uint8_t *m, uint8_t ct[KS_KEM_CT_LEN], uint8_t ss[KS_KEM_SS_LEN]);

// Protocol 1's proof of the pairing key on each side: HMAC-SHA256(key, label || nk || nd || uid).
void ks_auth_mac(const uint8_t key[KS_KEY_LEN], const char *label, const uint8_t nk[KS_NONCE_LEN],
                 const uint8_t nd[KS_NONCE_LEN], const char *uid, uint8_t out[32]);
#define KS_LABEL_AUTH_K "KSv1 auth kiosko"
#define KS_LABEL_AUTH_D "KSv1 auth screen"

// Protocol 2's: HMAC-SHA256(key, label || nk || nd || uid || SHA256(ek) [|| SHA256(ct)]). Kiosko's
// covers the session's ML-KEM key; the screen's (`ct` not NULL), that and its ciphertext.
void ks_auth_mac2(const uint8_t key[KS_KEY_LEN], const char *label, const uint8_t nk[KS_NONCE_LEN],
                  const uint8_t nd[KS_NONCE_LEN], const char *uid, const uint8_t ek[KS_KEM_EK_LEN],
                  const uint8_t *ct, uint8_t out[32]);
#define KS_LABEL2_AUTH_K "KSv2 auth kiosko"
#define KS_LABEL2_AUTH_D "KSv2 auth screen"

// Protocol 1's session keys: HKDF-SHA256(ikm = pairing key, salt = nk || nd, info = "KSv1 session"),
// 64 bytes: the first 32 seal Kiosko->screen, the last 32 screen->Kiosko.
int ks_session_init(ks_session_t *s, const uint8_t key[KS_KEY_LEN], const uint8_t nk[KS_NONCE_LEN],
                    const uint8_t nd[KS_NONCE_LEN], bool device);
// Protocol 2's: HKDF-SHA256(ikm = pairing key || ML-KEM secret, salt = nk || nd || SHA256(ek) ||
// SHA256(ct), info = "KSv2 session"), split the same way.
int ks_session_init2(ks_session_t *s, const uint8_t key[KS_KEY_LEN], const uint8_t ss[KS_KEM_SS_LEN],
                     const uint8_t nk[KS_NONCE_LEN], const uint8_t nd[KS_NONCE_LEN],
                     const uint8_t ek[KS_KEM_EK_LEN], const uint8_t ct[KS_KEM_CT_LEN], bool device);

// A sealed message on the wire: u32 BE length L, then L bytes = ciphertext || tag.
// The plaintext is type byte || payload. AAD = the 4 length bytes. Nonce = 0x00000000 || u64 BE seq.
// In place: `buf` holds the plaintext and receives ciphertext || tag (room for len + KS_TAG_LEN).
int ks_seal(ks_dir_t *d, uint8_t *buf, size_t len, uint8_t hdr[4]);
// In place: `buf` (len bytes, tag included) becomes the plaintext (len - KS_TAG_LEN bytes).
int ks_open(ks_dir_t *d, const uint8_t hdr[4], uint8_t *buf, size_t len);

// SPAKE2 (RFC 9382) over P-256 with SHA-256, the screen being B, with ML-KEM-768 (protocol 2).
// w is derived from the code and the screen's uid; idA = "kiosko", idB = uid.
//   TT = idA, idB, X, Y, K, w, then (protocol 2) Kiosko's ek and the screen's ct, each with its
//        8-byte little-endian length.
//   Protocol 2: IKM = SHA256(TT) || ML-KEM secret; KcA || KcB = HKDF(IKM, "KSv2 confirm", 64);
//               cA = HMAC(KcA, TT), cB = HMAC(KcB, TT); key = HKDF(IKM, "KSv2 pair key", 32).
// This firmware pairs with protocol 2 only.
void ks_spake_w(const char *uid, const char *code, uint8_t w[32]);   // SHA256("KSv2 pake w" || uid || ":" || code) mod n
// `y`: NULL for a random scalar (tests pass their own). `ek`, `ct`, `ss`: Kiosko's ML-KEM key, and
// the ciphertext and secret ks_kem_encaps made for it. Returns 0 on success, <0 if X is invalid.
int ks_spake_respond(const uint8_t w[32], const uint8_t *y, const uint8_t X[KS_POINT_LEN], const char *uid,
                     const uint8_t ek[KS_KEM_EK_LEN], const uint8_t ct[KS_KEM_CT_LEN], const uint8_t ss[KS_KEM_SS_LEN],
                     uint8_t Y[KS_POINT_LEN], uint8_t cB[32], uint8_t cA[32], uint8_t key[KS_KEY_LEN]);

// Constant-time comparison.
bool ks_equal(const uint8_t *a, const uint8_t *b, size_t n);
