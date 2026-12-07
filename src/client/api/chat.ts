import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { UIMessage } from '@tanstack/ai-react';
import { apiFetch, apiPatch, apiPut, apiDelete } from './client';

export type ChatMessage = UIMessage;
export type ChatPart = ChatMessage['parts'][number];
export type ProposalState = 'applied' | 'dismissed';
/** Tool-Aufruf im Verlauf; `proposal_state` merkt sich, was aus einer Vorschlagskarte wurde. */
export type ToolCallPart = Extract<ChatPart, { type: 'tool-call' }> & { proposal_state?: ProposalState };

export interface ProposalSample {
  id: number;
  bu_date: string | null;
  counterparty: string | null;
  category?: string | null;
  amount: number | null;
  direction: string | null;
}

interface ProposalBase { reason?: string | null; error?: string }

/** Ergebnisse der propose*-Tools (src/server/chat.ts) */
export type Proposal = ProposalBase & (
  | { proposal: 'category_change'; new_category: string; category_exists: boolean; ids: number[]; count: number; locked: number; samples: ProposalSample[] }
  | {
    proposal: 'rule';
    rule: { category: string; pattern: string; match_field: string; match_type: string; direction?: 'debit' | 'credit' | null };
    matches: number; differing: number; locked: number; samples: ProposalSample[];
    already_exists: boolean; category_exists: boolean;
  }
  | { proposal: 'budget'; category: string; amount: number; avg: number; current_budget: number | null }
);

export interface ChatThreadSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
}

interface ChatThread { id: string; title: string; messages: ChatMessage[] }

export function useChatThreads() {
  return useQuery<ChatThreadSummary[]>({ queryKey: ['chatThreads'], queryFn: () => apiFetch('/chat/threads') });
}

export function useChatThread(id: string | null) {
  return useQuery<ChatThread | null>({
    queryKey: ['chatThread', id],
    queryFn: () => apiFetch(`/chat/threads/${id}`),
    enabled: !!id,
    staleTime: Infinity,
  });
}

export function useSaveChatThread() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, messages }: { id: string; messages: ChatMessage[] }) => apiPut(`/chat/threads/${id}`, { messages }),
    onSuccess: (_d, v) => {
      qc.setQueryData<ChatThread | null>(['chatThread', v.id], (old) => ({ ...(old || { id: v.id, title: '' }), messages: v.messages }));
      qc.invalidateQueries({ queryKey: ['chatThreads'] });
    },
  });
}

export function useRenameChatThread() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => apiPatch(`/chat/threads/${id}`, { title }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['chatThreads'] }),
  });
}

export function useDeleteChatThread() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete(`/chat/threads/${id}`),
    onSuccess: (_d, id) => {
      qc.removeQueries({ queryKey: ['chatThread', id] });
      qc.invalidateQueries({ queryKey: ['chatThreads'] });
    },
  });
}
