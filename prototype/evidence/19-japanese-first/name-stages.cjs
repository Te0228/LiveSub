// Instrument benchmark inputs only. Never imported by the application.
const { performance } = require('node:perf_hooks')
exports.record = function record(pipeline, clock) {
  const now = () => Math.round(performance.now() - clock().origin)
  for (const stage of ['partial', 'final']) {
    pipeline.japanese.prependListener(stage, (text) => {
      if (text) clock().stages.push({ at: now(), stage, text })
    })
  }
  for (const stage of ['translator', 'phraseTranslator', 'nounTranslator', 'japaneseRetry', 'personContext', 'personName']) {
    const instance = pipeline[stage]
    if (!instance) continue
    const translate = instance.translate.bind(instance)
    instance.translate = async (text, ...args) => {
      const item = { at: now(), stage, text }
      clock().stages.push(item)
      try {
        const result = await translate(text, ...args)
        item.result = result
        return result
      } finally {
        item.end = now()
      }
    }
  }
}
