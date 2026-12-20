import { BlobReader, BlobWriter, ZipReader, ZipWriter } from '@zip.js/zip.js'
import { conversationJsonWriter } from './conversation-stream.ts'
import { markdownChunks } from './conversations.ts'
import type { Conversation } from './conversations.ts'

const conversationFile = /^conversations(?:[-_]?(\d+))?\.json$/i

function basename(path: string): string {
  return path.split(/[/\\]/).at(-1) ?? ''
}

export async function readChatGptZip(file: Blob): Promise<{ conversations: Conversation[]; jsonFiles: number }> {
  const zip = new ZipReader(new BlobReader(file), { useWebWorkers: false })
  try {
    const entries = await zip.getEntries().catch((cause: unknown) => {
      throw new Error('ZIP 파일을 열 수 없습니다. ChatGPT에서 내보낸 ZIP 파일을 선택하세요.', { cause })
    })
    const jsonEntries = entries.flatMap((entry) => {
      if (entry.directory) return []
      const match = conversationFile.exec(basename(entry.filename))
      return match ? [{ entry, part: Number(match[1] ?? -1) }] : []
    }).sort((first, second) => first.part - second.part)

    if (!jsonEntries.length) {
      throw new Error('ZIP에서 conversations.json 또는 번호가 붙은 대화 JSON 파일을 찾지 못했습니다.')
    }

    const conversations: Conversation[] = []
    for (const { entry } of jsonEntries) {
      try {
        const writer = conversationJsonWriter((conversation) => conversations.push(conversation))
        await entry.getData(writer, { checkSignature: true })
      } catch (cause) {
        throw new Error(`“${basename(entry.filename)}” 파일의 대화 데이터를 읽을 수 없습니다.`, { cause })
      }
    }
    return { conversations, jsonFiles: jsonEntries.length }
  } finally {
    await zip.close()
  }
}

function markdownFilename(title: string, used: Set<string>): string {
  const clean = title.normalize('NFC').replace(/[<>:"/\\|?*\p{Cc}]/gu, '-').trim()
  let stem = Array.from(clean).slice(0, 60).join('').replace(/^[. ]+|[. ]+$/g, '') || '대화'
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem)) stem = `_${stem}`

  let filename = `${stem}.md`
  let suffix = 2
  while (used.has(filename.toLowerCase())) {
    filename = `${stem} (${suffix}).md`
    suffix += 1
  }
  used.add(filename.toLowerCase())
  return filename
}

function markdownStream(conversation: Conversation): ReadableStream<Uint8Array> {
  const chunks = markdownChunks(conversation)
  return new ReadableStream<string>({
    pull(controller) {
      const next = chunks.next()
      if (next.done) controller.close()
      else controller.enqueue(next.value)
    },
  }).pipeThrough(new TextEncoderStream())
}

export async function createMarkdownZip(conversations: readonly Conversation[]): Promise<Blob> {
  if (!conversations.length) throw new Error('변환할 대화를 선택하세요.')

  const zip = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false })
  const usedFilenames = new Set<string>()
  for (const conversation of conversations) {
    const filename = markdownFilename(conversation.title, usedFilenames)
    await zip.add(filename, markdownStream(conversation))
  }
  return await zip.close()
}
