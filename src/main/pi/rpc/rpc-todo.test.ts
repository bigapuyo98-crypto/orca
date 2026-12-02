import { expect, it } from 'vitest'
import type { AgentJournalItemBody } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { itemBlocks } from '../../../shared/agent-session/view/structured-agent-session-item-blocks'
import { nativeChatDockedTaskList } from '../../../shared/native-chat/input/task-lists/native-chat-task-list-state'
import type { NativeChatMessage } from '../../../shared/native-chat/native-chat-types'
import { foldToolMessages } from '../../../shared/native-chat/tools/native-chat-tool-fold'
import { nativeChatRowRendersContent } from '../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import { createPiHistoryImportPlan } from './history/rpc-history-import'
import { createPiTranscriptCollector } from '../../native-chat/agent-session-journal/history-import/journal-pi-active-branch'
import { legacyItemBody } from '../../native-chat/agent-session-journal/history-import/journal-replacement-items'
import { PiRpcContextUsage } from './rpc-context-usage'
import { PiRpcMessages } from './rpc-messages'

const args = { action: 'update', id: 1, status: 'in_progress', activeForm: 'probing Alpha' }
const details = {
  action: 'update',
  params: args,
  tasks: [
    { id: 1, subject: 'Probe Alpha', status: 'in_progress', activeForm: 'probing Alpha' },
    { id: 2, subject: 'Probe Beta', status: 'pending' },
    { id: 3, subject: 'Removed', status: 'deleted' }
  ],
  nextId: 4
}
const content = [{ type: 'text', text: 'Updated #1 (pending → in_progress)' }]
const expected = {
  tasks: [
    { content: 'Probe Alpha', status: 'in_progress', activeForm: 'probing Alpha' },
    { content: 'Probe Beta', status: 'pending' }
  ]
}

function messageFromBody(body: AgentJournalItemBody, id: string): NativeChatMessage {
  const projected = itemBlocks({ body, itemId: id, sequence: 1, revision: 1, observedAt: 1 })
  if (!projected) {
    throw new Error('Expected a visible journal item')
  }
  return { ...projected, id, timestamp: 1, source: 'transcript' }
}

it('docks only successful complete Pi todo results while retaining the original call', () => {
  const rpc = new PiRpcMessages('g', new PiRpcContextUsage())
  const rows: NativeChatMessage[] = []
  function receive(event: Record<string, unknown>) {
    const change = rpc.tool({ toolName: 'todo', toolCallId: 't', ...event })[0]
    if (!change || !('body' in change)) {
      throw new Error('Expected a journal item')
    }
    rows.push(messageFromBody(change.body, String(rows.length)))
    return nativeChatDockedTaskList(rows)
  }
  const close = { type: 'tool_execution_end', result: { content, details } }
  expect(receive({ type: 'tool_execution_start', args })).toBeNull()
  expect(receive({ type: 'tool_execution_update', partialResult: close.result })).toBeNull()
  expect(receive(close)).toEqual(expected)
  expect(rows.at(-1)?.blocks[0]).toMatchObject({ type: 'tool-call', name: 'todo', input: args })
  expect(receive({ type: 'tool_execution_end' })).toEqual(expected)
  const empty = { content, details: { ...details, tasks: [] } }
  expect(receive({ ...close, result: empty, toolName: 'read' })).toEqual(expected)
  expect(receive({ ...close, result: empty, isError: true })).toEqual(expected)
  expect(
    receive({ ...close, result: { content, details: { ...empty.details, error: 'missing' } } })
  ).toEqual(expected)
  expect(
    receive({
      ...close,
      result: { content, details: { ...details, tasks: [details.tasks[0], { subject: 'Broken' }] } }
    })
  ).toEqual(expected)
  expect(receive({ ...close, result: empty })).toBeNull()
})

async function openBranch(entries: unknown[]): Promise<NativeChatMessage[]> {
  const collector = createPiTranscriptCollector(
    (message) => messageFromBody(legacyItemBody(message), message.id),
    (_line, index) => ({ provider: 'legacy', agent: 'pi', sessionId: 's', recordId: String(index) })
  )
  const messages: NativeChatMessage[] = []
  try {
    entries.forEach((entry, index) => collector.record(JSON.stringify(entry), String(index), index))
    await collector.project((message) => messages.push(message))
  } finally {
    collector.close()
  }
  return messages
}

it('restores the active Pi branch todo result when the saved conversation is opened', async () => {
  const call = { type: 'toolCall', id: 't', name: 'todo', arguments: args }
  const result = { role: 'toolResult', toolName: 'todo', toolCallId: 't', content, details }
  const entries = [
    { type: 'session', version: 3 },
    { type: 'message', id: 'a', parentId: null, message: { role: 'assistant', content: [call] } },
    { type: 'message', id: 'b', parentId: 'a', message: result },
    {
      type: 'message',
      id: 'c',
      parentId: 'b',
      message: { ...result, details: { ...details, tasks: [] } }
    },
    { type: 'message', id: 'd', parentId: 'b', message: { role: 'user', content: 'continue' } }
  ]
  const messages = await openBranch(entries)
  expect(messages.map((message) => message.id)).toEqual(['a', 'b', 'd'])
  expect(nativeChatDockedTaskList(foldToolMessages(messages))).toEqual(expected)
})

it('restores the branch snapshot across compaction without adding a visible tool row', async () => {
  const result = { role: 'toolResult', toolName: 'todo', toolCallId: 't', content, details }
  const state = {
    type: 'custom',
    customType: 'rpiv-todo-state',
    id: 's',
    parentId: null,
    data: details
  }
  const before = { type: 'message', id: 'r', parentId: 's', message: result }
  const kept = {
    type: 'message',
    id: 'k',
    parentId: 'r',
    message: { role: 'user', content: 'continue' }
  }
  const compression = {
    type: 'compaction',
    id: 'p',
    parentId: 'k',
    firstKeptEntryId: 'k',
    summary: 'summary'
  }
  const abandoned = { ...state, id: 'abandoned', parentId: 'r', data: { ...details, tasks: [] } }
  const header = { type: 'session', version: 3 }
  const messages = await openBranch([header, state, before, abandoned, kept, compression])
  expect(messages.filter((m) => nativeChatRowRendersContent(m.blocks)).map((m) => m.id)).toEqual([
    'p',
    'k'
  ])
  expect(nativeChatDockedTaskList(messages)).toEqual(expected)
  const older = await openBranch([header, { ...before, parentId: null }, kept, compression])
  expect(nativeChatDockedTaskList(older)).toEqual(expected)
  for (const unrelated of [
    { ...state, customType: 'another-extension' },
    { ...before, message: { ...result, isError: true } },
    { ...before, message: { ...result, role: 'assistant' } },
    { ...before, message: undefined }
  ]) {
    const ignored = await openBranch([
      header,
      { ...unrelated, id: 'r', parentId: null },
      kept,
      compression
    ])
    expect(nativeChatDockedTaskList(ignored)).toBeNull()
  }
  const cleared = { ...state, id: 'clear', parentId: 'p', data: { ...details, tasks: [] } }
  const stale = { ...before, id: 'late-result', parentId: 'clear' }
  const damage = { ...state, id: 'damage', parentId: 'late-result', data: {} }
  const after = await openBranch([header, state, before, kept, compression, cleared, stale, damage])
  expect(nativeChatDockedTaskList(after)).toBeNull()
  const plan = await createPiHistoryImportPlan({
    sessionFile: 's',
    epoch: 'e',
    path: [cleared, stale, damage],
    divider: false,
    rewound: false,
    reads: { historyItems: async () => [] },
    check: () => {}
  })
  const imported =
    plan?.mutations.flatMap((mutation, index) =>
      mutation.kind === 'item' ? [messageFromBody(mutation.body, String(index))] : []
    ) ?? []
  expect(imported.filter((m) => nativeChatRowRendersContent(m.blocks))).toHaveLength(1)
  expect(nativeChatDockedTaskList([...messages, ...imported])).toBeNull()
})
