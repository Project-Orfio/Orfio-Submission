#include "rfid_reader.h"

#include <SPI.h>
#include <esp_timer.h>

namespace {

uint64_t clockMs() {
    return static_cast<uint64_t>(esp_timer_get_time()) / 1000;
}

} // namespace

RfidReader::RfidReader(uint8_t sck, uint8_t miso, uint8_t mosi, uint8_t cs, uint8_t reset)
    : reader_(cs, reset), sck_(sck), miso_(miso), mosi_(mosi), cs_(cs) {}

bool RfidReader::begin() {
    SPI.begin(sck_, miso_, mosi_, cs_);
    reader_.PCD_Init();
    antennaOff_ = false;
    version_ = reader_.PCD_ReadRegister(MFRC522::VersionReg);
    return readerResponding();
}

bool RfidReader::readerResponding() {
    return version_ != 0 && version_ != 0xFF &&
           reader_.PCD_ReadRegister(MFRC522::VersionReg) == version_ &&
           (reader_.PCD_ReadRegister(MFRC522::TxControlReg) & 0x03) == 0x03;
}

orfio::Reading RfidReader::recover() {
    // An interrupted selection may leave a card in READY/ACTIVE. Cycle the RF field
    // before treating any subsequent no-response result as absence.
    reader_.PCD_AntennaOff();
    antennaOff_ = true;
    readyAt_ = clockMs() + 10;
    return {};
}

orfio::Reading RfidReader::poll(uint64_t now) {
    if (now < readyAt_) return {};
    if (reinitialize_) {
        reinitialize_ = !begin();
        readyAt_ = clockMs() + (reinitialize_ ? 500 : 10);
        return {};
    }
    if (antennaOff_) {
        reader_.PCD_AntennaOn();
        antennaOff_ = false;
        readyAt_ = clockMs() + 10;
        return {};
    }
    if (!readerResponding()) {
        reinitialize_ = true;
        readyAt_ = clockMs() + 500;
        return {};
    }

    byte atqa[2]{};
    byte atqaSize = sizeof(atqa);
    const auto wake = reader_.PICC_WakeupA(atqa, &atqaSize);
    orfio::Reading result;
    if (wake == MFRC522::STATUS_TIMEOUT &&
        (reader_.PCD_ReadRegister(MFRC522::ComIrqReg) & 0x01) != 0 && readerResponding()) {
        result.kind = orfio::ReadingKind::absent;
        return result;
    }
    if (wake != MFRC522::STATUS_OK || atqaSize != sizeof(atqa) ||
        reader_.PICC_Select(&reader_.uid) != MFRC522::STATUS_OK) {
        return recover();
    }

    if (reader_.PICC_HaltA() != MFRC522::STATUS_OK ||
        !orfio::formatUid(reader_.uid.uidByte, reader_.uid.size, result.uid)) {
        return recover();
    }

    result.kind = orfio::ReadingKind::card;
    return result;
}
