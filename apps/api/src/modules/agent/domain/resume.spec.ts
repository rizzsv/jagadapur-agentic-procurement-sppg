import { findTurnSequenceViolations } from './turn-sequence.js';
import { rebuildConversation, type StoredStep } from './resume.js';

/**
 * Replaying a paused run (T-38 decision 6, KAN-21).
 *
 * Two promises are tested here, and both are about fidelity rather than
 * output: the conversation handed back to Gemini is one it could have taken
 * part in, and the thought signature inside each model turn survives the trip
 * through Postgres untouched (AI_AGENT.md §6).
 */

const SIGNATURE = 'Cv0BAdHtim8kR2xPbGRlblNpZ25hdHVyZQ==';

/** A model turn as Gemini sends it: a thought part, then the call. */
function planTurn(): unknown {
  return {
    role: 'model',
    parts: [{ text: '{"steps":[{"id":"s1","tujuan":"Ambil menu","tool":"get_menu_plan"}]}' }],
  };
}

function callTurn(toolName: string): unknown {
  return {
    role: 'model',
    parts: [
      { thoughtSignature: SIGNATURE },
      { functionCall: { name: toolName, args: { periodId: 'per-1' } } },
    ],
  };
}

function steps(): StoredStep[] {
  return [
    {
      type: 'PLAN',
      toolName: null,
      result: { steps: [] },
      isError: false,
      modelContent: planTurn(),
    },
    {
      type: 'TOOL_CALL',
      toolName: 'get_menu_plan',
      result: { menu: [] },
      isError: false,
      modelContent: callTurn('get_menu_plan'),
    },
    {
      type: 'TOOL_CALL',
      toolName: 'request_approval',
      result: { approvalId: 'apr-1' },
      isError: false,
      modelContent: callTurn('request_approval'),
    },
  ];
}

describe('rebuildConversation', () => {
  it('menyusun percakapan yang sah menurut aturan giliran Gemini', () => {
    // The replay has its own way of breaking the rules: it rebuilds the turns
    // from rows and used to go straight from the plan to the first tool call,
    // a jump that never happened in the run it claims to be replaying.
    const { history } = rebuildConversation(steps());

    expect(findTurnSequenceViolations(history)).toEqual([]);
  });

  it('menyisipkan giliran jembatan sesudah rencana, persis seperti run aslinya', () => {
    const { history } = rebuildConversation(steps());

    expect(history[0]?.role).toBe('user');
    expect(history[1]?.role).toBe('model');
    expect(history[2]).toEqual({
      role: 'user',
      parts: [
        {
          text: 'Rencana diterima. Jalankan langkah pertama sekarang dengan memanggil tool yang sesuai.',
        },
      ],
    });
    expect(history[3]?.role).toBe('model');
  });

  it('mengembalikan thoughtSignature utuh setelah bolak-balik lewat AgentStep', () => {
    // The round trip a resume actually makes: the turn is written to a JSON
    // column and read back. A signature rebuilt from text, or dropped on the
    // way, is answered with a 400 on the next turn — the one failure mode that
    // only shows up after somebody waited hours for an approval.
    const stored = steps().map((step) => ({
      ...step,
      modelContent: JSON.parse(JSON.stringify(step.modelContent)) as unknown,
    }));

    const { history } = rebuildConversation(stored);
    const signatures = history
      .filter((turn) => turn.role === 'model')
      .flatMap((turn) => turn.parts)
      .map((part) => (part as { thoughtSignature?: unknown }).thoughtSignature)
      .filter((value): value is string => typeof value === 'string');

    expect(signatures).toEqual([SIGNATURE, SIGNATURE]);
  });

  it('menghitung panggilan tool yang sudah terpakai dan baris berikutnya', () => {
    const resumed = rebuildConversation(steps());

    expect(resumed.toolCallCount).toBe(2);
    expect(resumed.nextSequence).toBe(3);
  });

  it('menjawab panggilan yang ditunda, seperti run aslinya', () => {
    // Gemini may call several tools in one turn; the live loop runs the first
    // and declines the rest. A replay that answers only the first is refused.
    const stored = steps();
    const both = {
      role: 'model',
      parts: [
        { functionCall: { name: 'get_menu_plan', args: {} } },
        { functionCall: { name: 'get_inventory', args: {} } },
      ],
    };
    stored[1] = { ...stored[1]!, modelContent: both };

    const { history } = rebuildConversation(stored);

    expect(findTurnSequenceViolations(history)).toEqual([]);
    expect(JSON.stringify(history)).toContain('CALL_DEFERRED');
  });

  it('mengirim ulang hasil tool persis seperti yang dibaca model', () => {
    const stored = steps();
    const payload = { ok: false, kode: 'QUOTES_INCOMPLETE', pesan: 'Kurang TELUR.' };
    stored[1] = { ...stored[1]!, result: payload, isError: true };

    const { history } = rebuildConversation(stored);

    expect(history[4]?.parts).toEqual([
      { functionResponse: { name: 'get_menu_plan', response: payload } },
    ]);
  });

  it('memutar ulang giliran orkestrator dan melewati giliran model yang kosong', () => {
    const reminder = { role: 'user', parts: [{ text: 'Run belum boleh ditutup.' }] };
    const stored: StoredStep[] = [
      ...steps(),
      {
        type: 'MODEL_MESSAGE',
        toolName: null,
        result: { teks: null },
        isError: false,
        modelContent: { role: 'model', parts: [] },
      },
      {
        type: 'OBSERVATION',
        toolName: null,
        result: {},
        isError: false,
        modelContent: reminder,
      },
    ];

    const { history } = rebuildConversation(stored);

    expect(history.at(-1)).toEqual(reminder);
    expect(findTurnSequenceViolations(history)).toEqual([]);
  });

  it('tidak menyisipkan giliran jembatan untuk rencana yang ditolak', () => {
    // A failed plan attempt is followed by the retry prompt, not by "the plan
    // is accepted". Saying both would tell the model its rejected plan stood.
    const rejected: StoredStep[] = [
      {
        type: 'PLAN',
        toolName: null,
        result: { gagal: 'NOT_JSON' },
        isError: true,
        modelContent: { role: 'model', parts: [{ text: 'Baik, saya akan mulai.' }] },
      },
      ...steps().slice(0, 1),
    ];

    const { history } = rebuildConversation(rejected);

    expect(history.filter((turn) => turn.role === 'user')).toHaveLength(2);
  });
});
