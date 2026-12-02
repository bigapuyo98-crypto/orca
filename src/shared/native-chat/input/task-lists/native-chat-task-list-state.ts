import { normalizeNativeChatTaskList, type NativeChatTaskList } from './native-chat-task-list'
import type { NativeChatMessage, NativeChatToolCallBlock } from '../../native-chat-types'
import { pairToolBlocks } from '../../tools/native-chat-tool-pairs'

type TaskSnapshot = { list: NativeChatTaskList; source: 'call' | 'state' | 'history-result' }
const snapshots = new WeakMap<NativeChatMessage, TaskSnapshot | null>()
// Folding copies messages but keeps their blocks, so the list keeps its identity until the plan changes.
const callSnapshots = new WeakMap<NativeChatToolCallBlock, NativeChatTaskList | null>()

function callSnapshot(call: NativeChatToolCallBlock): NativeChatTaskList | null {
  if (!callSnapshots.has(call)) {
    callSnapshots.set(call, normalizeNativeChatTaskList(call.name, call.input))
  }
  return callSnapshots.get(call) ?? null
}

function latestSnapshot(message: NativeChatMessage): TaskSnapshot | null {
  if (snapshots.has(message)) {
    return snapshots.get(message) ?? null
  }
  let snapshot: TaskSnapshot | null = null
  if (message.role === 'system') {
    const [block] = message.blocks
    if (block?.type === 'text' && block.taskList) {
      snapshot = { list: block.taskList, source: 'state' }
    }
  }
  if (message.role === 'assistant' || message.role === 'tool') {
    for (const { call, result } of pairToolBlocks(message.blocks)) {
      if (call?.state === 'failed' || result?.isError) {
        continue
      }
      const list = result?.taskList ?? (call && message.role === 'assistant' && callSnapshot(call))
      if (list) {
        snapshot = { list, source: result?.taskListFallback ? 'history-result' : 'call' }
      }
    }
  }
  snapshots.set(message, snapshot)
  return snapshot
}

/** The plan docked above the composer: the latest accepted snapshot, gone once it is emptied. */
export function nativeChatDockedTaskList(
  messages: readonly NativeChatMessage[]
): NativeChatTaskList | null {
  // Pi 的历史工具结果可能晚于提交状态才返回。遇到已提交的状态时，以它为准。
  let list: NativeChatTaskList | null = null
  for (let index = messages.length - 1; index >= 0; index--) {
    const snapshot = latestSnapshot(messages[index])
    if (!snapshot) {
      continue
    }
    if (snapshot.source === 'state') {
      list = snapshot.list
      break
    }
    list ??= snapshot.list
    if (snapshot.source === 'call') {
      break
    }
  }
  return list?.tasks.length ? list : null
}
