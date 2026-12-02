import { z } from 'zod'
import type { NativeChatTaskList } from '../../../shared/native-chat/input/task-lists/native-chat-task-list'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { asRecord } from '../../ai-vault/parsing/session-record-fields'

const todoDetails = lazyZodSchema(() =>
  z.object({
    nextId: z.int(),
    error: z.undefined().optional(),
    tasks: z.array(
      z.object({
        id: z.int(),
        subject: z.string().trim().min(1),
        status: z.enum(['pending', 'in_progress', 'completed', 'deleted']),
        activeForm: z.string().optional()
      })
    )
  })
)

export function piTodoTaskList(toolName: unknown, result: unknown): NativeChatTaskList | undefined {
  if (toolName !== 'todo') {
    return undefined
  }
  return piTodoSnapshot(asRecord(result)?.details)
}

export function piTodoSnapshot(details: unknown): NativeChatTaskList | undefined {
  const parsed = todoDetails.safeParse(details)
  if (!parsed.success) {
    return undefined
  }
  return {
    tasks: parsed.data.tasks.flatMap(({ subject, status, activeForm }) =>
      status === 'deleted'
        ? []
        : [{ content: subject, status, ...(activeForm ? { activeForm } : {}) }]
    )
  }
}

export function piTodoStateEntry(entry: Record<string, unknown>): NativeChatTaskList | undefined {
  return entry.type === 'custom' && entry.customType === 'rpiv-todo-state'
    ? piTodoSnapshot(entry.data)
    : undefined
}

export function piTodoHistoryResult(
  entry: Record<string, unknown>
): NativeChatTaskList | undefined {
  const message = asRecord(entry.message)
  return entry.type === 'message' && message?.role === 'toolResult' && message.isError !== true
    ? piTodoTaskList(message.toolName, message)
    : undefined
}
