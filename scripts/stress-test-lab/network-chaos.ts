export type NetworkFault = { call: number; code?: 'unavailable' | 'permission-denied' | 'deadline-exceeded'; delayMs?: number };

export class NetworkChaos {
  calls = 0;
  online = true;
  constructor(readonly faults: NetworkFault[] = []) {
    if (faults.some(fault => !Number.isInteger(fault.call) || fault.call < 1 || (fault.delayMs ?? 0) < 0 || (fault.delayMs ?? 0) > 1000)) {
      throw new Error('Fault calls must be positive; delay must be 0–1000 ms.');
    }
  }
  async request<T>(operation: () => T | Promise<T>): Promise<T> {
    const call = ++this.calls;
    if (!this.online) throw Object.assign(new Error('Synthetic connection is offline'), { code: 'unavailable' });
    const fault = this.faults.find(item => item.call === call);
    if (fault?.delayMs) await new Promise(resolve => setTimeout(resolve, fault.delayMs));
    if (fault?.code) throw Object.assign(new Error(`Synthetic ${fault.code} at call ${call}`), { code: fault.code });
    return operation();
  }
}
