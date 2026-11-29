import PDFDocument from 'pdfkit'

export function renderPciPdf(lines: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 54, size: 'LETTER' })
    const chunks: Buffer[] = []
    doc.on('data', (chunk: Buffer) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
    doc.fontSize(16).text(lines[0] ?? 'Observer.to')
    doc.moveDown()
    doc.fontSize(11)
    for (const line of lines.slice(1)) {
      doc.text(line)
      doc.moveDown(0.35)
    }
    doc.end()
  })
}
