// Operate on ASR words only. The final word of a live hypothesis may still be growing.
const connector =
  /^(?:a|an|the|and|but|or|as|for|if|since|while|that|whose|when|although|to|from|by|with|of|in|at|on|into|about|than|because|how|what|where|whether|during|instead|out|between|before|after|this|these|those|all|such|very|new|next|more|most|each|every|some|other)$/i
const dangling =
  /^(?:not|no|never|without|don't|doesn't|isn't|can't|cannot|didn't|won't|wouldn't|wasn't|weren't|aren't|am|was|were|be|been|being|is|are|has|have|had|do|does|did|will|may|might|shall|can|could|must|would|should|going|getting|also|include|includes|including|it's|they're|i'm|that's|there's)$/i
const number =
  /^(?:[0-9].*|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|zero|thir|fif|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|\w+teen|hundred|thousand|million|billion|trillion|point)$/i
const subject = /^(?:it|they|you|we|he|she|i|there|its|their|your|his|her|our|my|who|which|here)$/i
const weak = (word: string) =>
  connector.test(word) || dangling.test(word) || number.test(word) || subject.test(word)

export function leadingPhrase(input: string, following = ''): string {
  const words = input.trim().split(/\s+/)
  const last = words[words.length - 1]
  if (/^(?:going|also)$/i.test(last)) return ''
  if (dangling.test(last) && words.some((w) => /n['’]t$|^(not|no|never|without|cannot)$/i.test(w))) return ''
  while (
    words.length > 1 &&
    (connector.test(words[words.length - 1]) || dangling.test(words[words.length - 1]))
  )
    following = words.pop()!
  const end = words[words.length - 1]
  if (weak(end) || end.length < 3 || (!following && end.length < 4) || /[0-9]/.test(end)) return ''
  if (
    words.length === 1 &&
    /^(also|every|these|those|since|until|first|about|under|there|across|without|after|before|being|could|where|around|above|would|among|other|their|which|during|another|either|almost|often|still|might|everywhere|always|because|between)$/i.test(
      end
    )
  )
    return ''
  if (
    words.length === 1 &&
    !(end.length >= 6 && (/ly$/i.test(end) || !!following)) &&
    !(end.length >= 5 && (dangling.test(following) || connector.test(following)))
  )
    return ''
  if (words.length > 1 && /^(most|more|less|very)$/i.test(words[words.length - 2]) && /ly$/i.test(end))
    return ''
  if (/'s$/i.test(end) || /^\w+n't$/i.test(end)) return ''
  if (words.length === 2 && subject.test(words[0]) && end.length < 4) return ''
  return words.join(' ')
}
