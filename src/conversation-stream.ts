import { readConversation } from './conversations.ts'
import type { Conversation } from './conversations.ts'

type ArrayState = 'start' | 'first' | 'next' | 'separator' | 'end'

export function conversationJsonWriter(onConversation: (conversation: Conversation) => void): WritableStream<Uint8Array> {
  const decoder = new TextDecoder()
  let state: ArrayState = 'start'
  let index = 0
  let objectDepth = 0
  let inString = false
  let escaped = false
  const objectChunks: string[] = []

  function writeText(text: string): void {
    let objectStart = 0
    for (let position = 0; position < text.length; position += 1) {
      const char = text[position]
      if (objectDepth > 0) {
        if (inString) {
          if (escaped) escaped = false
          else if (char === '\\') escaped = true
          else if (char === '"') inString = false
        } else if (char === '"') {
          inString = true
        } else if (char === '{') {
          objectDepth += 1
        } else if (char === '}') {
          objectDepth -= 1
          if (objectDepth === 0) {
            // JSON.parse validates the complete object and its nested values.
            objectChunks.push(text.slice(objectStart, position + 1))
            const record: unknown = JSON.parse(objectChunks.join(''))
            objectChunks.length = 0
            onConversation(readConversation(record, index))
            index += 1
            state = 'separator'
          }
        }
        continue
      }

      if (char === ' ' || char === '\t' || char === '\n' || char === '\r') continue
      if (state === 'start' && char === '[') {
        state = 'first'
      } else if ((state === 'first' || state === 'separator') && char === ']') {
        state = 'end'
      } else if (state === 'separator' && char === ',') {
        state = 'next'
      } else if ((state === 'first' || state === 'next') && char === '{') {
        objectStart = position
        objectDepth = 1
      } else {
        throw new SyntaxError('대화 목록이 유효한 JSON 배열이어야 합니다.')
      }
    }

    if (objectDepth > 0 && text.length > objectStart) {
      objectChunks.push(text.slice(objectStart))
    }
  }

  return new WritableStream({
    write(chunk) {
      writeText(decoder.decode(chunk, { stream: true }))
    },
    close() {
      writeText(decoder.decode())
      if (state !== 'end') throw new SyntaxError('대화 JSON 배열이 끝나기 전에 파일이 끝났습니다.')
    },
  })
}
