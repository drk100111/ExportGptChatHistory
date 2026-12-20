import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BlobReader, BlobWriter, TextReader, TextWriter, ZipReader, ZipWriter } from '@zip.js/zip.js'
import { createMarkdownZip, readChatGptZip } from '../src/archive.ts'
import { conversationJsonWriter } from '../src/conversation-stream.ts'
import { createDateRange, filterMessages, readConversations, toMarkdown } from '../src/conversations.ts'
import type { Conversation, Message } from '../src/conversations.ts'

function exportedMessage(role: string, text: string, iso: string | null) {
  return {
    author: { role },
    create_time: iso === null ? null : Date.parse(iso) / 1000,
    content: { content_type: 'text', parts: [text] },
  }
}

function exportedConversation(title: string, messages = [exportedMessage('user', '가짜 대화', null)]) {
  const nodes = messages.map((message, index) => [
    `node-${index}`, { parent: index ? `node-${index - 1}` : 'root', message },
  ])
  return {
    title,
    current_node: `node-${messages.length - 1}`,
    mapping: { root: { parent: null, message: null }, ...Object.fromEntries(nodes) },
  }
}

async function fixtureZip(files: Record<string, string>): Promise<Blob> {
  const writer = new ZipWriter(new BlobWriter(), { useWebWorkers: false })
  for (const [filename, text] of Object.entries(files)) {
    await writer.add(filename, new TextReader(text))
  }
  return writer.close()
}

async function unzipMarkdown(zip: Blob): Promise<Record<string, string>> {
  const reader = new ZipReader(new BlobReader(zip), { useWebWorkers: false })
  try {
    const files = await reader.getEntries()
    const entries = await Promise.all(files.map(async (file) => {
      assert.equal(file.directory, false)
      return [file.filename, await file.getData(new TextWriter(), { checkSignature: true })]
    }))
    return Object.fromEntries(entries)
  } finally {
    await reader.close()
  }
}

const boundaryChat = exportedConversation('날짜 경계', [
  exportedMessage('user', '시작 직전', '2025-02-28T14:59:59.999Z'),
  exportedMessage('assistant', '시작일 자정', '2025-02-28T15:00:00.000Z'),
  exportedMessage('user', '종료일 마지막 밀리초', '2025-03-01T14:59:59.999Z'),
  exportedMessage('assistant', '다음 날 자정', '2025-03-01T15:00:00.000Z'),
  exportedMessage('user', '시간이 없는 메시지', null),
])

function messageTexts(messages: readonly Message[]) {
  return messages.map(({ text }) => text)
}

test('includes KST midnight and the last millisecond of the end date', () => {
  const [{ messages }] = readConversations([boundaryChat])
  const range = createDateRange('2025-03-01', '2025-03-01')
  assert.deepEqual(messageTexts(filterMessages(messages, range)), ['시작일 자정', '종료일 마지막 밀리초'])
})

test('supports either date alone and retains undated messages with both dates blank', () => {
  const [{ messages }] = readConversations([boundaryChat])
  assert.deepEqual(messageTexts(filterMessages(messages, createDateRange('2025-03-01', ''))), [
    '시작일 자정', '종료일 마지막 밀리초', '다음 날 자정',
  ])
  assert.deepEqual(messageTexts(filterMessages(messages, createDateRange('', '2025-03-01'))), [
    '시작 직전', '시작일 자정', '종료일 마지막 밀리초',
  ])
  assert.deepEqual(messageTexts(filterMessages(messages, createDateRange('', ''))), [
    '시작 직전', '시작일 자정', '종료일 마지막 밀리초', '다음 날 자정', '시간이 없는 메시지',
  ])
})

test('validates date order and calendar dates', () => {
  assert.throws(() => createDateRange('2025-03-02', '2025-03-01'), /종료일/)
  assert.throws(() => createDateRange('2025-02-29', ''), /유효한 날짜/)
  assert.throws(() => createDateRange('0000-01-01', ''), /유효한 날짜/)
  assert.equal(createDateRange('', '2024-02-29').endExclusive, Date.parse('2024-02-29T15:00:00Z'))
})

test('uses the active branch and preserves visible text and attachment markers', () => {
  const conversation = {
    title: '# 제목\n *예시*',
    current_node: 'answer',
    mapping: {
      root: { parent: null, message: exportedMessage('system', '시스템 메시지', null) },
      question: {
        parent: 'root',
        message: {
          ...exportedMessage('user', '', null),
          content: { parts: ['질문', { content_type: 'image_asset_pointer', asset_pointer: 'file-service://fake' }] },
        },
      },
      hidden: {
        parent: 'question',
        message: { ...exportedMessage('assistant', '숨겨진 메시지', null), metadata: { is_visually_hidden_from_conversation: true } },
      },
      toolCall: {
        parent: 'hidden', message: { ...exportedMessage('assistant', '도구 호출', null), recipient: 'tool' },
      },
      answer: {
        parent: 'toolCall', message: exportedMessage('assistant', '```ts\n  const x = 1\n```', '2025-02-28T15:00:00Z'),
      },
      otherBranch: { parent: 'question', message: exportedMessage('assistant', '다른 답변', null) },
    },
  }
  const [result] = readConversations([conversation])
  assert.deepEqual(messageTexts(result.messages), ['질문\n\n[이미지 첨부]', '```ts\n  const x = 1\n```'])
  const markdown = toMarkdown(result)
  assert.match(markdown, /^# \\# 제목 \\\*예시\\\*/)
  assert.match(markdown, /## ChatGPT · 2025\. 3\. 1\. 00:00:00 KST/)
  assert.match(markdown, /```ts\n  const x = 1\n```/)
})

test('recovers timestamp order when the active branch cannot be followed', () => {
  const conversation = {
    title: null,
    current_node: 'later',
    mapping: {
      later: { parent: 'later', message: exportedMessage('assistant', '나중', '2025-02-28T17:00:00Z') },
      earlier: { parent: null, message: exportedMessage('user', '먼저', '2025-02-28T16:00:00Z') },
    },
  }
  const [result] = readConversations([conversation])
  assert.equal(result.title, '제목 없는 대화')
  assert.deepEqual(messageTexts(result.messages), ['먼저', '나중'])
})

test('reads unnumbered and all numbered JSON entries while skipping other ZIP files', async () => {
  const source = await fixtureZip({
    'nested/conversations-010.json': JSON.stringify([exportedConversation('열 번째')]),
    'nested/conversations_2.json': JSON.stringify([exportedConversation('두 번째')]),
    'Conversations3.JSON': JSON.stringify([exportedConversation('세 번째')]),
    'conversations.json': `\uFEFF${JSON.stringify([boundaryChat, exportedConversation('기본 파일')])}`,
    'user.json': 'invalid JSON',
    'conversations-notes.json': 'invalid JSON',
    'assets/image.txt': 'ignored archive content',
  })

  const { conversations, jsonFiles } = await readChatGptZip(source)
  assert.equal(jsonFiles, 4)
  assert.deepEqual(conversations.map(({ title }) => title), ['날짜 경계', '기본 파일', '두 번째', '세 번째', '열 번째'])

  const [selected] = conversations
  const zip = await createMarkdownZip([{
    ...selected,
    messages: filterMessages(selected.messages, createDateRange('2025-03-01', '2025-03-01')),
  }])
  const files = await unzipMarkdown(zip)
  assert.deepEqual(Object.keys(files), ['날짜 경계.md'])
  assert.match(files['날짜 경계.md'], /시작일 자정/)
  assert.match(files['날짜 경계.md'], /종료일 마지막 밀리초/)
  assert.doesNotMatch(files['날짜 경계.md'], /시작 직전|다음 날 자정|시간이 없는 메시지/)
})

test('emits each conversation before the end of a JSON array split across UTF-8 chunks', async () => {
  const conversations: Conversation[] = []
  const writer = conversationJsonWriter((conversation) => conversations.push(conversation)).getWriter()
  const text = '앞\uFEFF뒤 🟩 { \\ " ]'
  const first = exportedConversation('첫 대화', [exportedMessage('user', text, null)])
  const encoder = new TextEncoder()

  for (const byte of encoder.encode(`\uFEFF[${JSON.stringify(first)}`)) {
    await writer.write(Uint8Array.of(byte))
  }
  assert.equal(conversations.length, 1)
  assert.equal(conversations[0].messages[0].text, text)

  await writer.write(encoder.encode(`,${JSON.stringify(exportedConversation('두 번째 대화'))}]\n`))
  await writer.close()
  assert.deepEqual(conversations.map(({ title }) => title), ['첫 대화', '두 번째 대화'])
})

test('accepts archives that only have numbered files and explains missing or malformed data', async () => {
  const numberedOnly = await fixtureZip({ 'conversations-001.json': JSON.stringify([boundaryChat]) })
  assert.equal((await readChatGptZip(numberedOnly)).conversations.length, 1)

  const noConversations = await fixtureZip({ 'chat.html': '<p>no JSON</p>' })
  await assert.rejects(readChatGptZip(noConversations), /찾지 못했습니다/)

  const invalidJson = await fixtureZip({ 'conversations-002.json': '{' })
  await assert.rejects(readChatGptZip(invalidJson), /conversations-002\.json/)

  const truncatedJson = await fixtureZip({ 'conversations.json': `[${JSON.stringify(boundaryChat)}` })
  await assert.rejects(readChatGptZip(truncatedJson), /conversations\.json/)

  const trailingComma = await fixtureZip({ 'conversations.json': `[${JSON.stringify(boundaryChat)},]` })
  await assert.rejects(readChatGptZip(trailingComma), /conversations\.json/)

  const emptyArray = await fixtureZip({ 'conversations.json': ' [ ]\n' })
  assert.deepEqual((await readChatGptZip(emptyArray)).conversations, [])

  await assert.rejects(readChatGptZip(new Blob(['not a zip'])), /ZIP 파일을 열 수 없습니다/)
})

test('writes UTF-8 Markdown to unique filenames without directory separators', async () => {
  const text = `${'a'.repeat(65_535)}🟩 끝`
  const conversations = readConversations([
    exportedConversation('한글/제목', [exportedMessage('user', text, null)]),
    exportedConversation('한글\\제목'),
    exportedConversation('NUL.log'),
  ])
  const files = await unzipMarkdown(await createMarkdownZip(conversations))
  assert.deepEqual(Object.keys(files), ['한글-제목.md', '한글-제목 (2).md', '_NUL.log.md'])
  assert(files['한글-제목.md'].endsWith(`${text}\n`))
  assert.match(files['한글-제목 (2).md'], /가짜 대화/)
  assert.match(files['_NUL.log.md'], /가짜 대화/)
})
