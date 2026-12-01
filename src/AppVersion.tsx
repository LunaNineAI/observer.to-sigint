import pkg from '../package.json'

export function AppVersion() {
  return <p className="note app-version">Version {pkg.version}</p>
}
