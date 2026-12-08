export async function sendEmail(input: { to: string; subject: string; text: string }): Promise<'sent' | 'logged'> {
  const key = process.env.RESEND_API_KEY?.trim()
  if (!key) {
    // A sign-in mail carries a single-use token, so the body stays out of the
    // log unless the operator asks for it on their own machine.
    const body = process.env.MAIL_LOG_BODY === '1'
      ? `\n${input.text}`
      : '\n(body withheld: set MAIL_LOG_BODY=1 to print it)'
    console.log(`Observer.to email (no RESEND_API_KEY)\nTo: ${input.to}\nSubject: ${input.subject}${body}`)
    return 'logged'
  }
  const from = process.env.EMAIL_FROM?.trim()
  if (!from) throw new Error('EMAIL_FROM is required')
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: input.subject,
      text: input.text,
    }),
  })
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500)
    throw new Error(`email failed (${response.status}) ${detail}`)
  }
  return 'sent'
}
