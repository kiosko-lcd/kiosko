# ML-KEM-768 for the screen firmware

FIPS 203 ML-KEM-768, used by protocol 2 of the remote screen protocol
(`docs/remote-screen.md`): its secret goes into the pairing key and into every
session's keys, so traffic recorded today can't be opened by breaking P-256
later (with a quantum computer). The screen only ever *encapsulates* (Kiosko
makes the keys), through `ks_kem_encaps` in `main/ks_proto.c`.

## Where it comes from

`pqclean/` is [PQClean](https://github.com/PQClean/PQClean)'s portable
implementation, `crypto_kem/ml-kem-768/clean`, with `common/fips202.{c,h}`
and `common/randombytes.h`, unchanged, as the `pqcrypto-mlkem` 0.1.1 crate
(crates.io, `rustpq/pqcrypto`) ships them. License: CC0 / public domain
(`pqclean/LICENSE`).

The one file that is ours is `pqclean/compat.h`: upstream's also defines x86
AVX type shims and includes glibc's `<features.h>`, which ESP-IDF's newlib
doesn't have. Ours keeps only what this code uses (`PQCLEAN_VLA`,
`PQCLEAN_PREVENT_BRANCH_HACK`), with upstream's definitions.

`PQCLEAN_randombytes` is defined in `main/ks_proto.c` (the hardware RNG on the
screen, `/dev/urandom` in the host test). Only the deterministic entry points
(`*_derand`) are called; the randomness comes from `ks_random`.

The firmware's host test (`test/test_proto.c`, run by
`.github/workflows/firmware.yml`) checks this code byte for byte against the
vectors Kiosko writes with `@noble/post-quantum` (`packages/core/src/remote/vectors.ts`):
two independent implementations that must agree.

SHA-256 of the vendored files:

```
c00b39d8a7a1523630976fb17bf6f23a2fe949465396976d45f49cba5ad3e9fa  cbd.c
4871baddebf2d4771d86b5088719123e2e43addce1a3c0eca75b4d18970ffc1f  fips202.c
094209bf4ce8b2d857846c8378708156e1d37c1ed4ad90678ac95f4a5950614b  indcpa.c
f5f3f5c8c7646479923b7a978fa963d894e020917fbe9135812691b15f21f010  kem.c
c8ef4f66d14f3e3bb40643d1f066d187d55a30008211ffcfbcfda022118c7b97  ntt.c
94937bc6f82c7b57ee17d0c721780812d264be73fa0b2b83a79e2a9b690ddf05  poly.c
de5e2509f02d6e267fd0d834494c742e1964ae8defad853486bfe78ffec7acb2  polyvec.c
df8cc0ea0a9b357fc5649caba850baecaa260b166e89abf598e3ef52a79f06e9  reduce.c
aea6e14d0e83429569cecc8cdddb4122ab5d3bf3dae83964c9daf5264fb62ac0  symmetric-shake.c
8b32c676ba3e7687cbfdf6e785f3be1a53323c5b3dbce6787a671917628cdf37  verify.c
1d19ed89d16fdb47254df9ebf24ab21de24af08079b8f205262c2d40ad634d18  api.h
7310996b7838250b187627cb9da5cf2d1d0fe2abb966644e769237d93353f07d  cbd.h
bf99a54bc1988380418054a18bd5a14d059770e70c1aac23b6d9c914539168e0  fips202.h
785e637c9a56d0b6a031a65548b8c3eea0b55777d1424e0c2da373b057758eb2  indcpa.h
529e8d3ce89517489827fc3eef3339bab85176a13e6c5904e0f6ac2a2ef57aad  kem.h
d88d9713017aef62c08b248d14895420f386fdb064fc5112587c2d24575dc2ad  ntt.h
67af238b14774e430d933b1a2873834d98d5555f2b578e2765f25f94416adf8e  params.h
8367e5a190368435f6e234f4b6e4ace41bfd4b8c82377680b806077885b74c5d  poly.h
85d706d8114d9697f5428f0da187a57ec67c7e626f50a4de48c693f653b2cf34  polyvec.h
7ae401d4d5eeb41bfa738d1281d57da3f78f915ca94388d89f4f33cbe6a3fe1e  randombytes.h
2e942c482bedfb126b3f38ba1f7e4f5c339c24773afd21ec8b5e2b8bacd2fe8a  reduce.h
a8c0a0d440fd9baf43a1be8d4ef64c275433f150e9ab76a037835e495f7fbe7e  symmetric.h
64e0ae3578f60a1da91179d8a413723c19730486ac13bfc58fddb402d8a82ec2  verify.h
5d7798eec4d8c8ef0a72dfe805ec54dfd7b212d3928bf9695fda4095d22829ab  LICENSE
```

## Memory

Encapsulation keeps the expanded matrix on the stack: about 13 KB. The
connection tasks have 8 KB, so `session.c` runs it in a short-lived task of
its own (`kem_encaps`), made only while a handshake needs it.
