import mqtt from 'mqtt'
import { brokerOptions } from '../lib/connections'

// An independent, read-only handshake. Do not disturb live subscriptions.
export function checkBroker(url, signal) {
  return new Promise((resolve, reject) => {
    const probe = mqtt.connect(url, {
      ...brokerOptions(url), reconnectPeriod: 0, connectTimeout: 4500, clean: true,
    })
    let done = false
    function finish(error) {
      if (done) return
      done = true
      signal.removeEventListener('abort', abort)
      probe.end(true)
      if (error) reject(error)
      else resolve()
    }
    const abort = () => finish(new Error('Timed out.'))
    signal.addEventListener('abort', abort)
    probe.on('connect', () => finish())
    probe.on('error', () => finish(new Error('Broker unavailable or access denied.')))
    probe.on('close', () => finish(new Error('Connection closed.')))
    if (signal.aborted) abort()
  })
}
