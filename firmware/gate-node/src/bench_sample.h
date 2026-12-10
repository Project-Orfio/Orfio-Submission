#pragma once

#include <cinttypes>
#include <cstdio>

#include "direction.h"

struct BenchSensor {
    unsigned distance = 0;
    bool valid = false;
    orfio::Zone zone = orfio::Zone::unknown;
    uint64_t sampledAt = 0;
};

struct BenchSample {
    BenchSensor sensors[2];
    unsigned taps = 0;
    unsigned heldPolls = 0;
    unsigned readErrors = 0;
    unsigned entries = 0;
    unsigned exits = 0;
    unsigned invalidPairs = 0;
    uint64_t pairSkew = 0;
    uint64_t pairGap = 0;
    uint64_t lastPairAt = 0;
    unsigned phase = 0;

    int format(char* buffer, std::size_t size, unsigned mask, uint64_t now, bool readerReady) const {
        return std::snprintf(buffer, size,
            "ORFIO_BENCH,1,%u,%" PRIu64 ",%u,%u,%u,%u"
            ",%u,%u,%u,%" PRIu64 ",%u,%u,%u,%" PRIu64
            ",%" PRIu64 ",%" PRIu64 ",%u,%u,%u,%u\n",
            mask, now, static_cast<unsigned>(readerReady), taps, heldPolls, readErrors,
            sensors[0].distance, static_cast<unsigned>(sensors[0].valid),
            static_cast<unsigned>(sensors[0].zone), sensors[0].sampledAt,
            sensors[1].distance, static_cast<unsigned>(sensors[1].valid),
            static_cast<unsigned>(sensors[1].zone), sensors[1].sampledAt,
            pairSkew, pairGap, phase, entries, exits, invalidPairs);
    }
};
