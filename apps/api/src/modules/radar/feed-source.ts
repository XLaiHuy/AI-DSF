export function isSyndicationFeed(text: string) {
  const content = text.replace(/^(?:\s|<\?xml\b[^?]*\?>|<!--[\s\S]*?-->)+/iu, '')
  return /^<(?:rss|feed|channel|rdf:rdf)(?=[\s/>])/iu.test(content)
}
