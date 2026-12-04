export interface SensorPrefs {
  keep: boolean
  apiUrl: string
  token: string
}

export interface SensorDocument {
  keep: boolean
  apiUrl: string
  tokenBox: string
  legacyToken: string
}

export function serializeSensor(prefs: SensorPrefs, tokenBox: string): string {
  return JSON.stringify({
    keep: prefs.keep === true,
    apiUrl: typeof prefs.apiUrl === 'string' ? prefs.apiUrl : '',
    tokenBox: typeof tokenBox === 'string' ? tokenBox : '',
  })
}

export function parseSensor(raw: string): SensorDocument {
  const saved = JSON.parse(raw) as { keep?: unknown; apiUrl?: unknown; token?: unknown; tokenBox?: unknown }
  return {
    keep: saved.keep === true,
    apiUrl: typeof saved.apiUrl === 'string' ? saved.apiUrl : '',
    tokenBox: typeof saved.tokenBox === 'string' ? saved.tokenBox : '',
    legacyToken: typeof saved.token === 'string' ? saved.token : '',
  }
}
