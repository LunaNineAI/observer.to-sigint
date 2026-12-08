/**
 * Leaflet assigns `innerHTML` when a tooltip is given a string, and the names
 * that end up in map labels (SSIDs and Bluetooth device names) are chosen by
 * whoever is broadcasting nearby. Handing Leaflet a node built with
 * `textContent` keeps a hostile name as text instead of markup.
 */
export function tooltipText(text: string): HTMLElement {
  const node = document.createElement('div')
  node.textContent = text
  return node
}
