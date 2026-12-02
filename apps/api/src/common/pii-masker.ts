export function maskAccount(account: string): string {
  if (account.length <= 6) return '*'.repeat(account.length)
  return account.slice(0, 3) + '*'.repeat(account.length - 6) + account.slice(-3)
}

const verificationCode = /((?:m[aã]\s+(?:x[aá]c\s+th[uự]c|g[uử]i\s+v[eề]\s+m[aá]y|b[aả]o\s+m[aậ]t))\s*(?:(?:l[aà]|c[uủ]a\s+b[aạ]n)\s*|[:=]\s*)*)(\d(?:[ .-]?\d){3,7})(?![ .-]?\d)/giu
const bank = String.raw`VCB|Vietcombank|BIDV|CTG|VietinBank|TCB|Techcombank|MBB|MB(?:\s*Bank)?|ACB|VIB|VPB(?:\s*ank)?|TPB(?:\s*ank)?|STB|Sacombank|AGR|Agribank|HDBank|OCB|MSB|SHB|Eximbank|LPBank|SeABank|NCB`
const currency = String.raw`\s*(?:₫|(?:đ|VN[DĐ]|[đd][oồ]ng|tri[eệ]u|t[ỷỉy]|ngh[iì]n|ng[aà]n|tr|k)(?![\p{L}\p{M}\p{N}]))`
const bankAccount = new RegExp(String.raw`((?<!\p{L})(?:(?:${bank})|chuy[eể]n\s+(?:ti[eề]n|kho[aả]n)(?:\s+(?:v[aà]o|[đd][eế]n))?(?:\s+(?:${bank}))?)\s*[:#]?\s*)(\d(?:[ .-]?\d){7,8})(?![ .-]?\d|${currency})`, 'giu')
const landline = new RegExp(String.raw`(?<![\d+])(?:(?:\+84|0084)[ .-]?2|0[ .-]?2)(?:[ .-]?\d){9}(?![ .-]?\d|${currency})`, 'giu')
const bracketedLandline = new RegExp(String.raw`\((02\d{1,2})\)([ .-]?\d(?:[ .-]?\d){6,7})(?![ .-]?\d|${currency})`, 'giu')
const groupedIdentity = new RegExp(String.raw`(?<!\d[ -]?)(?=\d+[ -]\d)(?:\d(?:[ -]?\d){15}|\d(?:[ -]?\d){11})(?![ .-]?\d|${currency})`, 'giu')
const longIdentifier = new RegExp(String.raw`(?<!\d)\d{10,23}(?!\d|${currency})`, 'giu')
const labeledBankAccount = /((?<!\p{L})(?:STK|TK|số\s+tài\s+khoản|tài\s+khoản(?:\s+ngân\s+hàng)?|account)\s*(?:số\s+)?[:=#]?\s*)(\d(?:[ .-]?\d){6,31})(?![ .-]?\d)/giu

export function labeledBankAccountNumbers(text: string) {
  return Array.from(text.matchAll(labeledBankAccount), match => match[2])
}

export function maskPii(text: string, fullyRedact = false): string {
  const mask = (account: string) => fullyRedact ? '[ĐÃ CHE]' : maskAccount(account.replace(/[ .-]/g, ''))
  return text
    .replace(/[０-９]/gu, digit => digit.normalize('NFKC'))
    .replace(/([\p{L}\p{N}._%+'-]+)@([\p{L}\p{N}.-]+\.[\p{L}]{2,})/gu,
      (_match, local: string, domain: string) => fullyRedact ? '[ĐÃ CHE]' : Array.from(local)[0] + '***@' + domain)
    .replace(verificationCode, (_match, label: string) => label + (fullyRedact ? '[ĐÃ CHE]' : '***'))
    .replace(labeledBankAccount, (_match, label: string, digits: string) => label + mask(digits))
    .replace(/((?:CCCD|CMND|căn\s+cước(?:\s+công\s+dân)?)\s*[:#]?\s*)(\d(?:[ .-]?\d){7,22})(?!\d)/giu,
      (_match, label: string, digits: string) => label + mask(digits))
    .replace(/((?:STK|số\s+tài\s+khoản|tài\s+khoản)\s*[:#]?\s*)([a-z]{1,8}\d{5,24})(?![\da-z])/giu,
      (_match, label: string, account: string) => label + mask(account))
    .replace(bankAccount, (_match, label: string, digits: string) => label + mask(digits))
    .replace(landline, mask)
    .replace(bracketedLandline, (match, area: string, subscriber: string) =>
      area.length + subscriber.replace(/\D/g, '').length === 11 ? mask(area + subscriber) : match)
    .replace(groupedIdentity, mask)
    .replace(/(?<![\d+])(?:\(\+84\)|\+84|0084)[ .-]?[35789](?:[ .-]?\d){8}(?!\d)/g, (match) => {
      if (fullyRedact) return '[ĐÃ CHE]'
      const digits = match.replace(/[ ().-]/g, '')
      const prefix = digits.startsWith('+84') ? '+84' : '0084'
      const national = digits.slice(prefix.length)
      return prefix + national.slice(0, 2) + '****' + national.slice(-3)
    })
    .replace(/(?<![\d+])0[ .-]?[35789](?:[ .-]?\d){8}(?![ .-]?\d)/g,
      mask)
    .replace(longIdentifier, mask)
}
