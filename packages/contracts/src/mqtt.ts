export const MQTT_TOPICS_V1 = {
  gate: {
    events: 'orfio/v1/gate/events',
    status: 'orfio/v1/gate/status',
    commands: 'orfio/v1/gate/commands',
    acks: 'orfio/v1/gate/acks',
  },
  hall: {
    events: 'orfio/v1/hall/events',
    status: 'orfio/v1/hall/status',
    commands: 'orfio/v1/hall/commands',
    acks: 'orfio/v1/hall/acks',
  },
} as const;
