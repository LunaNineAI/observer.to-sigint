'use client'

export function NoticeSheet({ site }: { site: string }) {
  return (
    <main className="notice-sheet">
      <button type="button" className="notice-print" onClick={() => window.print()}>Print</button>
      <p className="notice-kicker">Observer.to</p>
      <h1>Cameras in use</h1>
      <p className="notice-line">Recording in progress</p>
      <p>Video is recorded. Audio is not.</p>
      <p className="notice-property">{site || 'Property: ____________________'}</p>
      <p><a href="https://observer.to/privacy">https://observer.to/privacy</a></p>
      <p className="notice-foot">This sheet is temporary. Replace it with a permanent sign.</p>
    </main>
  )
}
