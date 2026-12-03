# ML-KEM-768 (FIPS 203), PQClean's portable "clean" implementation (see README.md).
# PQCLEAN_randombytes is defined by main/ks_proto.c (only the deterministic _derand entry points are used).
idf_component_register(SRCS "pqclean/cbd.c" "pqclean/fips202.c" "pqclean/indcpa.c" "pqclean/kem.c" "pqclean/ntt.c"
                            "pqclean/poly.c" "pqclean/polyvec.c" "pqclean/reduce.c" "pqclean/symmetric-shake.c" "pqclean/verify.c"
                       INCLUDE_DIRS "pqclean")
# Upstream code, kept as it is: don't let the project's warning flags fail the build on it.
target_compile_options(${COMPONENT_LIB} PRIVATE -Wno-unused-parameter -Wno-sign-compare)
