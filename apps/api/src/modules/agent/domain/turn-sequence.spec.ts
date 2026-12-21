import {
  describeTurnSequenceViolations,
  findTurnSequenceViolations,
  type TurnSequenceRule,
} from './turn-sequence.js';
import type { LlmContent } from './llm-port.js';

/**
 * The conversation rules, one test per rule, passing and failing (T-32 fix).
 *
 * These are the rules the live `400` was about. They are asserted here rather
 * than only against a run, because a run proves the rules are *met* and these
 * prove the checker would have noticed if they were not — which is the half
 * that was missing when `ScriptedLlm` accepted everything.
 */

function userText(text: string): LlmContent {
  return { role: 'user', parts: [{ text }] };
}

function modelText(text: string): LlmContent {
  return { role: 'model', parts: [{ text }] };
}

function modelCall(name: string): LlmContent {
  return { role: 'model', parts: [{ functionCall: { name, args: {} } }] };
}

function toolAnswer(name: string): LlmContent {
  return { role: 'user', parts: [{ functionResponse: { name, response: { ok: true } } }] };
}

function rulesOf(contents: readonly LlmContent[]): TurnSequenceRule[] {
  return findTurnSequenceViolations(contents).map((violation) => violation.rule);
}

describe('findTurnSequenceViolations', () => {
  it('menerima percakapan yang sah: user, model memanggil tool, jawaban tool', () => {
    expect(
      rulesOf([
        userText('Susun rencana.'),
        modelCall('get_menu_plan'),
        toolAnswer('get_menu_plan'),
      ]),
    ).toEqual([]);
  });

  it('menolak percakapan kosong', () => {
    expect(rulesOf([])).toEqual(['EMPTY_CONVERSATION']);
  });

  it('menolak percakapan yang dimulai model', () => {
    expect(rulesOf([modelText('Halo.'), userText('Lanjut.')])).toEqual(['FIRST_TURN_NOT_USER']);
  });

  it('menolak permintaan yang berakhir dengan giliran model', () => {
    // The regression this whole change exists for: after a valid plan the
    // orchestrator sent the next turn with the plan text as the final content,
    // and Gemini answered 400 (AI_AGENT.md §6).
    expect(rulesOf([userText('Susun rencana.'), modelText('{"steps":[]}')])).toEqual([
      'LAST_TURN_NOT_USER',
    ]);
  });

  it('menolak giliran user terakhir yang tidak meminta apa pun', () => {
    expect(
      rulesOf([
        userText('Susun rencana.'),
        modelText('Siap.'),
        { role: 'user', parts: [{ thoughtSignature: 'abc' }] },
      ]),
    ).toEqual(['LAST_TURN_EMPTY']);
  });

  it('menolak giliran tanpa parts sama sekali', () => {
    expect(rulesOf([{ role: 'user', parts: [] }])).toEqual(['EMPTY_PARTS', 'LAST_TURN_EMPTY']);
  });

  it('menolak part yang objeknya kosong', () => {
    expect(
      rulesOf([userText('Mulai.'), { role: 'model', parts: [{}] }, userText('Lanjut.')]),
    ).toEqual(['EMPTY_PARTS']);
  });

  it('menolak functionCall yang tidak pernah dijawab', () => {
    expect(
      rulesOf([userText('Mulai.'), modelCall('request_quotes'), userText('Lanjutkan.')]),
    ).toEqual(['UNANSWERED_FUNCTION_CALL']);
  });

  it('menolak functionResponse dengan nama tool yang berbeda', () => {
    expect(
      rulesOf([userText('Mulai.'), modelCall('request_quotes'), toolAnswer('collect_quotes')]),
    ).toEqual(['UNANSWERED_FUNCTION_CALL']);
  });

  it('menolak giliran model yang memanggil dua tool tapi hanya satu dijawab', () => {
    // Gemini may answer with more than one call in a turn. The orchestrator
    // runs the first; if the others go unanswered the next request is illegal,
    // and the run dies on a 400 that has nothing to do with the tool it ran.
    const twoCalls: LlmContent = {
      role: 'model',
      parts: [
        { functionCall: { name: 'get_inventory', args: {} } },
        { functionCall: { name: 'get_menu_plan', args: {} } },
      ],
    };

    expect(rulesOf([userText('Mulai.'), twoCalls, toolAnswer('get_inventory')])).toEqual([
      'UNANSWERED_FUNCTION_CALL',
    ]);
    expect(
      rulesOf([
        userText('Mulai.'),
        twoCalls,
        {
          role: 'user',
          parts: [
            { functionResponse: { name: 'get_inventory', response: {} } },
            { functionResponse: { name: 'get_menu_plan', response: {} } },
          ],
        },
      ]),
    ).toEqual([]);
  });

  it('menerima jawaban tool yang dipisahkan satu giliran user lain', () => {
    // The order is what the API pairs on, not adjacency: the orchestrator is
    // allowed to put a plain instruction between a call and its answer.
    expect(
      rulesOf([
        userText('Mulai.'),
        modelCall('check_compliance'),
        toolAnswer('check_compliance'),
        userText('G1 disetujui, approvalId apr-1.'),
      ]),
    ).toEqual([]);
  });

  it('tidak menganggap thoughtSignature sebagai part kosong', () => {
    // The signature has to survive untouched or a resumed conversation is
    // rejected (AI_AGENT.md §6). A validator that called it empty would push
    // somebody to strip it.
    expect(
      rulesOf([
        userText('Mulai.'),
        {
          role: 'model',
          parts: [{ thoughtSignature: 'Cv0BAdHtim8=' }, { functionCall: { name: 'x', args: {} } }],
        },
        toolAnswer('x'),
      ]),
    ).toEqual([]);
  });

  it('melaporkan setiap pelanggaran, bukan hanya yang pertama', () => {
    const violations = findTurnSequenceViolations([
      modelCall('get_inventory'),
      modelText('Masih berpikir.'),
    ]);

    expect(violations.map((violation) => violation.rule)).toEqual([
      'FIRST_TURN_NOT_USER',
      'UNANSWERED_FUNCTION_CALL',
      'LAST_TURN_NOT_USER',
    ]);
    expect(describeTurnSequenceViolations(violations)).toContain('FIRST_TURN_NOT_USER');
    expect(violations[0]?.index).toBe(0);
  });
});
