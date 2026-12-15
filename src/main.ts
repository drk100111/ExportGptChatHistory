import './style.css'
import { createMarkdownZip, readChatGptZip } from './archive.ts'
import { createDateRange, filterMessages, formatKstDate } from './conversations.ts'
import type { Conversation, DateRange, Message } from './conversations.ts'

interface ListedConversation extends Conversation {
  index: number
  latestTimestamp: number | null
}

function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id)
  if (!element) throw new Error(`Missing element ${id}`)
  return element as T
}

const input = getElement<HTMLInputElement>('archive-input')
const chooseFile = getElement<HTMLButtonElement>('choose-file')
const dropZone = getElement('drop-zone')
const dropTitle = getElement('drop-title')
const dropDetail = getElement('drop-detail')
const uploadError = getElement('upload-error')
const startDate = getElement<HTMLInputElement>('start-date')
const endDate = getElement<HTMLInputElement>('end-date')
const dateError = getElement('date-error')
const resetDates = getElement<HTMLButtonElement>('reset-dates')
const conversationCount = getElement('conversation-count')
const listToolbar = getElement('list-toolbar')
const selectAll = getElement<HTMLInputElement>('select-all')
const list = getElement<HTMLUListElement>('conversation-list')
const emptyState = getElement('empty-state')
const emptyTitle = getElement('empty-title')
const emptyDetail = getElement('empty-detail')
const selectionCount = getElement('selection-count')
const download = getElement<HTMLButtonElement>('download')
const downloadLabel = getElement('download-label')
const exportStatus = getElement('export-status')

const numberFormat = new Intl.NumberFormat('ko-KR')
const selected = new Set<number>()
let archive: Awaited<ReturnType<typeof readChatGptZip>> | null = null
let visibleConversations: ListedConversation[] = []
let reading = false
let exporting = false

function updateSelection(): void {
  const count = visibleConversations.filter(({ index }) => selected.has(index)).length
  selectAll.checked = count > 0 && count === visibleConversations.length
  selectAll.indeterminate = count > 0 && count < visibleConversations.length
  chooseFile.disabled = reading || exporting
  download.disabled = count === 0 || reading || exporting
  const label = `선택한 대화 ${numberFormat.format(count)}개`
  if (selectionCount.textContent !== label) selectionCount.textContent = label
}

function setSelected(index: number, checked: boolean): void {
  if (checked) selected.add(index)
  else selected.delete(index)
}

function latestTimestamp(messages: readonly Message[]): number | null {
  let latest: number | null = null
  for (const { timestamp } of messages) {
    if (timestamp !== null && (latest === null || timestamp > latest)) latest = timestamp
  }
  return latest
}

function renderRow(conversation: ListedConversation): HTMLLIElement {
  const row = document.createElement('li')
  const label = document.createElement('label')
  label.className = 'conversation-row'

  const checkbox = document.createElement('input')
  checkbox.type = 'checkbox'
  checkbox.checked = selected.has(conversation.index)
  checkbox.addEventListener('change', () => {
    setSelected(conversation.index, checkbox.checked)
    exportStatus.hidden = true
    updateSelection()
  })

  const details = document.createElement('span')
  details.className = 'row-details'
  const title = document.createElement('span')
  title.className = 'row-title'
  title.textContent = conversation.title
  const count = document.createElement('span')
  count.className = 'row-count'
  count.textContent = `메시지 ${numberFormat.format(conversation.messages.length)}개`
  details.append(title, count)
  label.append(checkbox, details)

  if (conversation.latestTimestamp !== null) {
    const date = document.createElement('time')
    date.className = 'row-date'
    date.dateTime = new Date(conversation.latestTimestamp).toISOString()
    date.textContent = formatKstDate(conversation.latestTimestamp)
    label.append(date)
  }

  row.append(label)
  return row
}

function dateRange(): DateRange | null {
  resetDates.hidden = !startDate.value && !endDate.value
    && !startDate.validity.badInput && !endDate.validity.badInput
  try {
    if (!startDate.validity.valid || !endDate.validity.valid) {
      throw new Error('유효한 날짜를 입력하세요.')
    }
    const range = createDateRange(startDate.value, endDate.value)
    dateError.hidden = true
    dateError.textContent = ''
    startDate.removeAttribute('aria-invalid')
    endDate.removeAttribute('aria-invalid')
    return range
  } catch (error) {
    dateError.hidden = false
    dateError.textContent = error instanceof Error ? error.message : '기간을 확인하세요.'
    startDate.setAttribute('aria-invalid', 'true')
    endDate.setAttribute('aria-invalid', 'true')
    return null
  }
}

function renderConversations(): void {
  const range = dateRange()
  visibleConversations = []
  if (archive && range) {
    for (const [index, conversation] of archive.conversations.entries()) {
      const messages = filterMessages(conversation.messages, range)
      if (messages.length) {
        visibleConversations.push({ index, title: conversation.title, messages, latestTimestamp: latestTimestamp(messages) })
      }
    }
    visibleConversations.sort((first, second) => (second.latestTimestamp ?? -Number.MAX_VALUE)
      - (first.latestTimestamp ?? -Number.MAX_VALUE))
  }

  const fragment = document.createDocumentFragment()
  for (const conversation of visibleConversations) fragment.append(renderRow(conversation))
  list.replaceChildren(fragment)

  const count = visibleConversations.length
  list.hidden = count === 0
  listToolbar.hidden = count === 0
  emptyState.hidden = count > 0
  conversationCount.hidden = !archive || !range
  conversationCount.textContent = `${numberFormat.format(count)}개`
  if (!archive) {
    emptyTitle.textContent = '불러온 대화가 없습니다'
    emptyDetail.textContent = 'ZIP 파일을 열면 이곳에서 대화를 선택할 수 있어요.'
  } else if (!range) {
    emptyTitle.textContent = '변환 기간을 확인하세요'
    emptyDetail.textContent = '유효한 시작일과 종료일을 입력하세요.'
  } else if (range.start !== null || range.endExclusive !== null) {
    emptyTitle.textContent = '이 기간에 해당하는 대화가 없습니다'
    emptyDetail.textContent = '기간을 늘리거나 날짜를 비워 보세요.'
  } else {
    emptyTitle.textContent = '변환할 메시지가 없습니다'
    emptyDetail.textContent = '대화가 포함된 ChatGPT 내보내기 ZIP을 열어 보세요.'
  }
  exportStatus.hidden = true
  updateSelection()
}

async function openArchive(files: FileList | null): Promise<void> {
  if (!files?.length || reading || exporting) return

  uploadError.hidden = true
  if (files.length !== 1) {
    uploadError.hidden = false
    uploadError.textContent = 'ZIP 파일을 한 번에 하나만 선택하세요.'
    return
  }

  const file = files[0]
  const previousDetail = dropDetail.textContent
  reading = true
  dropZone.setAttribute('aria-busy', 'true')
  dropDetail.textContent = 'ZIP에서 대화를 읽는 중…'
  updateSelection()

  try {
    archive = await readChatGptZip(file)
    selected.clear()
    dropTitle.textContent = file.name
    const filesLabel = numberFormat.format(archive.jsonFiles)
    const conversationsLabel = numberFormat.format(archive.conversations.length)
    dropDetail.textContent = `JSON ${filesLabel}개 · 대화 ${conversationsLabel}개`
    chooseFile.textContent = '파일 변경'
    renderConversations()
  } catch (error) {
    dropDetail.textContent = previousDetail
    uploadError.hidden = false
    uploadError.textContent = error instanceof Error ? error.message : 'ZIP 파일을 읽을 수 없습니다.'
  } finally {
    reading = false
    dropZone.removeAttribute('aria-busy')
    updateSelection()
  }
}

async function downloadSelection(): Promise<void> {
  const conversations = visibleConversations.filter(({ index }) => selected.has(index))
  if (!conversations.length || reading || exporting) return

  exporting = true
  downloadLabel.textContent = 'ZIP 만드는 중…'
  exportStatus.hidden = true
  updateSelection()

  try {
    const file = await createMarkdownZip(conversations)
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = 'chatgpt-markdown.zip'
    document.body.append(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
    exportStatus.classList.remove('error-message')
    exportStatus.textContent = `Markdown ${numberFormat.format(conversations.length)}개를 ZIP에 담았습니다.`
  } catch {
    exportStatus.classList.add('error-message')
    exportStatus.textContent = 'ZIP을 만들지 못했습니다. 대화를 선택해 다시 시도하세요.'
  } finally {
    exportStatus.hidden = false
    exporting = false
    downloadLabel.textContent = 'Markdown ZIP 다운로드'
    updateSelection()
  }
}

chooseFile.addEventListener('click', () => input.click())
input.addEventListener('change', () => {
  void openArchive(input.files)
  input.value = ''
})

dropZone.addEventListener('dragover', (event) => {
  if (!event.dataTransfer?.types.includes('Files')) return

  event.preventDefault()
  event.dataTransfer.dropEffect = reading || exporting ? 'none' : 'copy'
  if (!reading && !exporting) dropZone.classList.add('dragging')
})
dropZone.addEventListener('dragleave', (event) => {
  if (!(event.relatedTarget instanceof Node) || !dropZone.contains(event.relatedTarget)) {
    dropZone.classList.remove('dragging')
  }
})
dropZone.addEventListener('drop', (event) => {
  event.preventDefault()
  dropZone.classList.remove('dragging')
  void openArchive(event.dataTransfer?.files ?? null)
})

startDate.addEventListener('input', renderConversations)
endDate.addEventListener('input', renderConversations)
resetDates.addEventListener('click', () => {
  startDate.value = ''
  endDate.value = ''
  renderConversations()
  startDate.focus()
})
selectAll.addEventListener('change', () => {
  for (const row of visibleConversations) setSelected(row.index, selectAll.checked)
  for (const checkbox of list.querySelectorAll('input')) checkbox.checked = selectAll.checked
  exportStatus.hidden = true
  updateSelection()
})
download.addEventListener('click', () => void downloadSelection())
