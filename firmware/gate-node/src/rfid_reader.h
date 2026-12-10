#pragma once

#include <MFRC522.h>

#include "gate.h"

class RfidReader {
public:
    RfidReader(uint8_t sck, uint8_t miso, uint8_t mosi, uint8_t cs, uint8_t reset);
    bool begin();
    orfio::Reading poll(uint64_t now);

private:
    bool readerResponding();
    orfio::Reading recover();

    MFRC522 reader_;
    uint8_t sck_;
    uint8_t miso_;
    uint8_t mosi_;
    uint8_t cs_;
    bool antennaOff_ = false;
    bool reinitialize_ = false;
    uint8_t version_ = 0;
    uint64_t readyAt_ = 0;
};
