/**
 * Индикатор «живые позы» в строке состояния: идут ли позы роботов из MQTT (контракт 10). Без них Live Map живёт
 * только опросом REST раз в 5 с — роботы прыгают. Подсказка говорит, что проверить в config.js.
 */
export const NO_DATA_MS = 10_000

/**
 * mqtt — { state, lastError, lastPoseAt } из useRobotMqtt; onlineRobots — сколько роботов на связи;
 * hasPassword — вписан ли mqttPassword. → { level: 'ok'|'warn'|'error'|'off', label, hint }
 */
export function livePositionsStatus({ state, lastError, lastPoseAt, onlineRobots, hasPassword, prefix, now }) {
  if (state === 'disabled' || state === 'idle') {
    return { level: 'off', label: 'Off', hint: 'Live positions are off. Check demo mode and MQTT in Settings → Connection.' }
  }
  const brokerHint = hasPassword
    ? 'Check Settings → Connection and the configured broker credentials'
    : 'mqttPassword is empty for this broker. Check Settings → Connection and broker access'
  if (state === 'error' || state === 'closed' || (state === 'connecting' && lastError)) {
    return {
      level: 'error',
      label: 'Offline',
      hint: `No connection to the MQTT broker${lastError ? ` (${lastError})` : ''}. ${brokerHint}. Positions update through FMS Server only.`,
    }
  }
  if (state === 'connecting') return { level: 'warn', label: 'Connecting…', hint: 'Connecting to the MQTT broker' }
  if (onlineRobots > 0 && (!lastPoseAt || now - lastPoseAt > NO_DATA_MS)) {
    return {
      level: 'warn',
      label: 'No positions',
      hint: `Connected to the broker, but no positions on ${prefix}/+/+/visualization for ${NO_DATA_MS / 1000} s. ` +
        'Check mqttInterface / mqttVersion in config.js against the robot topics.',
    }
  }
  return { level: 'ok', label: 'Online', hint: 'Live robot positions from the MQTT broker' }
}

export const LEVEL_COLORS = { ok: '#22c55e', warn: '#eab308', error: '#ef4444', off: '#94a3b8' }
