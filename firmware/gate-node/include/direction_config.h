#pragma once

// Defaults also support existing F-08 local_config.h files.
#ifndef ORFIO_S1_TRIG
#define ORFIO_S1_TRIG 27
#endif
#ifndef ORFIO_S1_ECHO
#define ORFIO_S1_ECHO 34
#endif
#ifndef ORFIO_S2_TRIG
#define ORFIO_S2_TRIG 32
#endif
#ifndef ORFIO_S2_ECHO
#define ORFIO_S2_ECHO 35
#endif
#ifndef ORFIO_PASSAGE_ENTER_MM
#define ORFIO_PASSAGE_ENTER_MM 600
#endif
#ifndef ORFIO_PASSAGE_CLEAR_MM
#define ORFIO_PASSAGE_CLEAR_MM 800
#endif
#ifndef ORFIO_PASSAGE_STABLE_PAIRS
#define ORFIO_PASSAGE_STABLE_PAIRS 2
#endif
#ifndef ORFIO_PASSAGE_TIMEOUT_MS
#define ORFIO_PASSAGE_TIMEOUT_MS 4000
#endif

#ifndef ORFIO_PING_QUIET_MS
#define ORFIO_PING_QUIET_MS 60
#endif
#ifndef ORFIO_PAIR_MAX_SKEW_MS
#define ORFIO_PAIR_MAX_SKEW_MS 180
#endif
#ifndef ORFIO_PAIR_MAX_GAP_MS
#define ORFIO_PAIR_MAX_GAP_MS 350
#endif

#ifndef ORFIO_GATE_BENCH
#define ORFIO_GATE_BENCH 0
#endif
#ifndef ORFIO_BENCH_SENSOR_MASK
#define ORFIO_BENCH_SENSOR_MASK 0
#endif
