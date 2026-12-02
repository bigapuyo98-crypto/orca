import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import type { NativeChatToolMetadata } from '../../native-chat/tools/native-chat-tool-identity'
import type { NativeChatTaskList } from '../../native-chat/input/task-lists/native-chat-task-list'
import type {
  AgentJournalBoundedPayload,
  AgentJournalToolCallEnding,
  AgentJournalToolCallState
} from './agent-session-journal-types'

export type AgentJournalToolCallItem = NativeChatToolMetadata & {
  kind: 'tool-call'
  name: string
  input: unknown
  /** Provider-supplied identity within this item stream; optional for mixed-version peers. */
  callId?: string
  state: AgentJournalToolCallState
  /** Only beside `state: 'failed'`, which builds that predate it read as they always did. Read
   *  both through `agentJournalToolCallLifecycle`. */
  endedAs?: AgentJournalToolCallEnding
  output?: AgentJournalBoundedPayload
  taskList?: NativeChatTaskList
}

export const TaskList = lazyZodSchema(() =>
  z.object({
    tasks: z.array(
      z.object({
        content: z.string(),
        status: z.enum(['pending', 'in_progress', 'completed']),
        activeForm: z.string().optional()
      })
    ),
    explanation: z.string().optional()
  })
)

export const ToolResultBlock = lazyZodSchema(() =>
  z.object({
    type: z.literal('tool-result'),
    output: z.string(),
    taskList: TaskList.optional(),
    taskListFallback: z.literal(true).optional(),
    isError: z.boolean().optional()
  })
)
