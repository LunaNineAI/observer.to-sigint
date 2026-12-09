export function BrandMark({ eyebrow }: { eyebrow?: string }) {
  return (
    <div className="brand">
      <img src="/brand/mark.png" alt="" width={40} height={40} />
      <div>
        {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
        <h1>Observer.to</h1>
      </div>
    </div>
  )
}
