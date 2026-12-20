type JsonObject = Record<string, unknown>

export interface Message {
  role: 'user' | 'assistant'
  timestamp: number | null
  text: string
}

export interface Conversation {
  title: string
  messages: readonly Message[]
}

export interface DateRange {
  start: number | null
  endExclusive: number | null
}

const dayInMilliseconds = 24 * 60 * 60 * 1000
const kst = 'Asia/Seoul'
const dateFormatter = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeZone: kst })
const timeFormatter = new Intl.DateTimeFormat('ko-KR', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: kst, hourCycle: 'h23',
})

function midnightInKst(date: string): number | null {
  if (!date) return null

  const midnightUtc = Date.parse(`${date}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000-') || !Number.isFinite(midnightUtc)
    || new Date(midnightUtc).toISOString().slice(0, 10) !== date) {
    throw new Error('유효한 날짜를 입력하세요.')
  }
  return Date.parse(`${date}T00:00:00+09:00`)
}

export function createDateRange(startDate: string, endDate: string): DateRange {
  const start = midnightInKst(startDate)
  const end = midnightInKst(endDate)
  if (start !== null && end !== null && start > end) {
    throw new Error('종료일을 시작일과 같거나 이후로 지정하세요.')
  }
  return { start, endExclusive: end === null ? null : end + dayInMilliseconds }
}

export function filterMessages(messages: readonly Message[], range: DateRange): readonly Message[] {
  const { start, endExclusive } = range
  if (start === null && endExclusive === null) return messages

  return messages.filter(({ timestamp }) => timestamp !== null
    && (start === null || timestamp >= start)
    && (endExclusive === null || timestamp < endExclusive))
}

export function formatKstDate(timestamp: number): string {
  return dateFormatter.format(timestamp)
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function attachmentText(part: JsonObject): string {
  switch (part.content_type) {
    case 'image_asset_pointer': return '[이미지 첨부]'
    case 'audio_asset_pointer': return '[오디오 첨부]'
    case 'video_asset_pointer':
    case 'real_time_user_audio_video_asset_pointer': return '[영상 첨부]'
    case 'file_asset_pointer': return '[파일 첨부]'
    default: return typeof part.asset_pointer === 'string' ? '[파일 첨부]' : ''
  }
}

function partText(part: unknown): string {
  if (typeof part === 'string') return part
  if (!isObject(part)) return ''
  return typeof part.text === 'string' ? part.text : attachmentText(part)
}

function messageTimestamp(value: unknown): number | null {
  if (typeof value !== 'number') return null

  const milliseconds = value * 1000
  return Number.isFinite(milliseconds) && Math.abs(milliseconds) <= 8.64e15 ? milliseconds : null
}

function readMessage(value: unknown): Message | null {
  if (!isObject(value) || !isObject(value.author) || !isObject(value.content)) return null

  const role = value.author.role
  if (role !== 'user' && role !== 'assistant') return null
  const metadata = isObject(value.metadata) ? value.metadata : null
  if (metadata?.is_visually_hidden_from_conversation === true) return null
  if (role === 'assistant' && typeof value.recipient === 'string' && value.recipient !== 'all') return null

  const parts = Array.isArray(value.content.parts) ? value.content.parts : []
  let text = parts.map(partText).filter((part) => part.trim()).join('\n\n')
  if (!text) text = partText(value.content)
  if (!text.trim() && Array.isArray(metadata?.attachments) && metadata.attachments.length > 0) {
    text = '[파일 첨부]'
  }
  return text.trim() ? { role, timestamp: messageTimestamp(value.create_time), text } : null
}

function activeBranch(nodes: Map<string, JsonObject>, currentNode: unknown): JsonObject[] | null {
  if (typeof currentNode !== 'string' || !currentNode) return null

  const branch: JsonObject[] = []
  const visited = new Set<string>()
  let nodeId = currentNode
  while (true) {
    const node = nodes.get(nodeId)
    if (!node || visited.has(nodeId)) return null

    visited.add(nodeId)
    branch.push(node)
    if (node.parent === null || node.parent === undefined) return branch.reverse()
    if (typeof node.parent !== 'string') return null
    nodeId = node.parent
  }
}

export function readConversations(value: unknown): Conversation[] {
  if (!Array.isArray(value)) throw new Error('대화 목록이 JSON 배열이어야 합니다.')

  return value.map(readConversation)
}

export function readConversation(record: unknown, index: number): Conversation {
  if (!isObject(record) || !isObject(record.mapping)) {
    throw new Error(`${index + 1}번째 대화의 메시지 구조를 읽을 수 없습니다.`)
  }

  const title = typeof record.title === 'string' ? record.title.trim() : ''
  const nodes = new Map<string, JsonObject>()
  for (const [id, node] of Object.entries(record.mapping)) {
    if (isObject(node)) nodes.set(id, node)
  }

  const branch = activeBranch(nodes, record.current_node)
  const messages = Array.from(branch ?? nodes.values(), (node) => readMessage(node.message))
    .filter((message) => message !== null)
  if (!branch) {
    messages.sort((first, second) => (first.timestamp ?? Number.MAX_VALUE) - (second.timestamp ?? Number.MAX_VALUE))
  }
  return { title: title || '제목 없는 대화', messages }
}

const markdownChunkSize = 64 * 1024

export function* markdownChunks(conversation: Conversation): Generator<string> {
  const title = conversation.title.replace(/\s+/g, ' ').replace(/[\\`*_\[\]<>#~&]/g, '\\$&')
  yield `# ${title}\n`

  for (const { role, timestamp, text } of conversation.messages) {
    const speaker = role === 'user' ? '사용자' : 'ChatGPT'
    const date = timestamp === null ? '' : ` · ${formatKstDate(timestamp)} ${timeFormatter.format(timestamp)} KST`
    yield `\n## ${speaker}${date}\n\n`
    for (let offset = 0; offset < text.length; offset += markdownChunkSize) {
      yield text.slice(offset, offset + markdownChunkSize)
    }
    yield '\n'
  }
}

export function toMarkdown(conversation: Conversation): string {
  return Array.from(markdownChunks(conversation)).join('')
}
