import { describe, expect, it } from 'vitest'
import type { OrganizationId, UserId } from '../../server/ids'
import {
  HIDDEN_MESSAGE,
  HIDDEN_TEXT,
  MAX_ATTACHMENTS,
  MAX_CITES,
  MAX_FILE_NAME_LENGTH,
  MAX_MESSAGE_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_REASON_LENGTH,
  SCOUT,
  addFile,
  canReadFile,
  checkSettings,
  draftStatusNote,
  editStatusNote,
  emailsDue,
  hiddenNotice,
  hiddenNoticeForOthers,
  messageNotice,
  recordScan,
  SCAN_JOB,
  hideContactDetails,
  milestoneList,
  postMessage,
  readEngagement,
  realtimeChannel,
  setLinks,
  shareStatusNote,
  viewStatusNote,
  workroomAccess,
  type StatusNote,
  type WorkroomActor,
  type WorkroomEngagement,
  type WorkroomFile,
  type WorkroomSettings,
} from './rules'

// Invented values throughout.
const usr = (n: number) => `usr_${String(n).padStart(26, '0')}` as UserId
const org = (n: number) => `org_${String(n).padStart(26, '0')}` as OrganizationId

const DEV = usr(10)
const OTHER_DEV = usr(11)
const CLIENT = usr(20)
const CLIENT_2 = usr(21)
const STAFF = usr(30)
const BUYER = org(7)
const OTHER_BUYER = org(8)

const developer: WorkroomActor = { role: 'developer', userId: DEV }
const otherDeveloper: WorkroomActor = { role: 'developer', userId: OTHER_DEV }
const client: WorkroomActor = { role: 'client', userId: CLIENT, orgId: BUYER }
const client2: WorkroomActor = { role: 'client', userId: CLIENT_2, orgId: BUYER }
const outsider: WorkroomActor = { role: 'client', userId: usr(22), orgId: OTHER_BUYER }
const staff: WorkroomActor = { role: 'staff', userId: STAFF }
const scout: WorkroomActor = { role: 'system', id: SCOUT }
const job: WorkroomActor = { role: 'system', id: 'email-job' }

const NOW = '2027-03-10T12:00:00.000Z'
const MIN = 60 * 1000
const at = (minutesAgo: number) => new Date(Date.parse(NOW) - minutesAgo * MIN).toISOString()

const settings: WorkroomSettings = {
  maxFileBytes: 1_000_000,
  emailDelayMinutes: 10,
  emailGapMinutes: 60,
  flagAfterHidden: 3,
}

const signedEngagement = (over: object = {}): WorkroomEngagement =>
  ({
    id: 'eng_1',
    clientOrgId: BUYER,
    developerUserId: DEV,
    status: 'active',
    source: 'client_picked',
    contractSignedAt: '2027-03-01T09:00:00.000Z',
    disputeOpen: false,
    repoUrl: null,
    trackerUrl: null,
    ...over,
  }) as WorkroomEngagement
const preContract = (over: object = {}) =>
  signedEngagement({ status: 'proposed', contractSignedAt: null, ...over })

const message = (over: object = {}) => ({
  id: 'msg_1',
  engagementId: 'eng_1',
  authorId: CLIENT,
  body: 'Hello there.',
  parentId: null,
  threadId: 'msg_1',
  attachmentIds: [],
  hidden: [],
  wholeHidden: false,
  createdAt: at(60),
  ...over,
})

const file = (over: object = {}) => ({
  id: 'file_1',
  engagementId: 'eng_1',
  uploadedBy: DEV,
  name: 'spec.pdf',
  sizeBytes: 100,
  contentType: 'application/pdf',
  storagePath: 'workroom/eng_1/abcd1234',
  addedAt: at(120),
  scan: 'clean',
  ...over,
})

const empty = { messages: [], files: [], hiddenBefore: 0, flaggedBefore: false }
const input = (over: object = {}) => ({
  body: 'Here is the plan.',
  parentId: null,
  attachmentIds: [],
  ...over,
})
const ctx = (actor: WorkroomActor, now = NOW) => ({ actor, now })

const ok = <T>(result: { ok: true; value: T } | { ok: false; problems: unknown }): T => {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.problems)}`)
  return result.value
}
const problems = (result: { ok: boolean; problems?: { field: string; message: string }[] }) => {
  if (result.ok) throw new Error('expected problems')
  return result.problems ?? []
}
const fields = (result: { ok: boolean; problems?: { field: string }[] }) =>
  problems(result as never).map((p) => p.field)

describe('checkSettings', () => {
  it('accepts sound settings and their edges', () => {
    for (const s of [
      settings,
      { ...settings, maxFileBytes: 1 },
      { ...settings, maxFileBytes: 5 * 1024 * 1024 * 1024 },
      { ...settings, emailDelayMinutes: 0 },
      { ...settings, emailDelayMinutes: 1440 },
      { ...settings, emailGapMinutes: 1 },
      { ...settings, emailGapMinutes: 10080 },
      { ...settings, flagAfterHidden: 1 },
      { ...settings, flagAfterHidden: 100 },
    ]) {
      expect(() => checkSettings(s)).not.toThrow()
    }
  })

  it.each([
    ['null', null, 'settings are required: the file size, the email timing and the flag'],
    ['text', 'x', 'settings are required'],
    [
      'file size 0',
      { ...settings, maxFileBytes: 0 },
      'maxFileBytes must be a whole number of bytes from 1 to 5 GiB',
    ],
    [
      'file size too big',
      { ...settings, maxFileBytes: 5 * 1024 * 1024 * 1024 + 1 },
      'maxFileBytes',
    ],
    ['file size in fractions', { ...settings, maxFileBytes: 1.5 }, 'maxFileBytes'],
    [
      'delay below 0',
      { ...settings, emailDelayMinutes: -1 },
      'emailDelayMinutes must be a whole number of minutes from 0 to 1440',
    ],
    ['delay too long', { ...settings, emailDelayMinutes: 1441 }, 'emailDelayMinutes'],
    [
      'gap 0',
      { ...settings, emailGapMinutes: 0 },
      'emailGapMinutes must be a whole number of minutes from 1 to 10080',
    ],
    ['gap too long', { ...settings, emailGapMinutes: 10081 }, 'emailGapMinutes'],
    [
      'flag 0',
      { ...settings, flagAfterHidden: 0 },
      'flagAfterHidden must be a whole number from 1 to 100',
    ],
    ['flag 101', { ...settings, flagAfterHidden: 101 }, 'flagAfterHidden'],
    ['flag as text', { ...settings, flagAfterHidden: '3' }, 'flagAfterHidden'],
  ])('throws for %s', (_name, value, message) => {
    expect(() => checkSettings(value as WorkroomSettings)).toThrow(RangeError)
    expect(() => checkSettings(value as WorkroomSettings)).toThrow(message)
  })
})

describe('hideContactDetails', () => {
  it.each([
    ['Mail me at jane.doe@mail.example.org', 'Mail me at [hidden]', ['email']],
    ['Call +1 415 555 0134 or (415) 555-0134', 'Call [hidden] or [hidden]', ['phone']],
    ['See https://dev.example.org/me and www.janedoe.dev', 'See [hidden] and [hidden]', ['link']],
    ['Pay me at paypal.me/jane', 'Pay me at [hidden]', ['link']],
    ['my telegram: jane_99, or @jane on whatsapp', 'my [hidden], or [hidden]', ['handle']],
    ['skype - jane.doe', '[hidden]', ['handle']],
    ['my skype is jane.doe', 'my [hidden]', ['handle']],
    ['venmo @jane-doe now', '[hidden] now', ['payment']],
    ['cash app $janedoe', '[hidden]', ['payment']],
    ['send it to $janedoe', 'send it to [hidden]', ['payment']],
    ['upi jane@okaxis', 'upi [hidden]', ['payment']],
    ['Ticket 4155550134', 'Ticket [hidden]', ['phone']],
    ['+44 20 7946 0958', '[hidden]', ['phone']],
    [
      'Email a@b.example.com, call +1 415 555 0134, see x.example.com',
      'Email [hidden], call [hidden], see [hidden]',
      ['email', 'phone', 'link'],
    ],
  ])('hides what is in %j', (text, shown, kinds) => {
    expect(hideContactDetails(text)).toEqual({ text: shown, hidden: kinds, wholeHidden: false })
  })

  it.each([
    'Let us discuss on a telegram bot later; the discord server has the spec',
    'paypal is fine for later but the contract first',
    'Budget is $5,000 for 2027-03-01 to 2027-04-01, 40 hours, v1.2.3',
    'We use Next.js, Node.js and ASP.NET, socket.io too',
    'Line items look good, signal the team',
    'Version 10.0.19041.1 and IP 192.168.1.1',
    'Order #1234567 shipped in 2019 - 2023',
    'Meet at 10:30 on 15/03/2027 for $50',
    'Great work 👩‍💻, merci beaucoup',
    '',
  ])('leaves ordinary text alone: %j', (text) => {
    expect(hideContactDetails(text)).toEqual({ text, hidden: [], wholeHidden: false })
  })

  it('hides the whole text when the safety net still finds something', () => {
    for (const [text, kind] of [
      ['message me on whatsapp(+44)', 'handle'],
      ['wechat-+86', 'handle'],
    ]) {
      expect(hideContactDetails(text)).toMatchObject({
        text: HIDDEN_MESSAGE,
        wholeHidden: true,
        hidden: [kind],
      })
    }
  })

  it('hides overlapping finds as one', () => {
    const r = hideContactDetails('Go to https://x.example.com/?u=a@b.example.com now')
    expect(r.text).toBe('Go to [hidden] now')
    expect(r.hidden).toEqual(['email', 'link'])
    expect(hideContactDetails('a@b.example.com').text).toBe(HIDDEN_TEXT)
  })

  it('keeps the text around what it hides as it was', () => {
    expect(hideContactDetails('Line one.\nMail a@b.example.com\tthen').text).toBe(
      'Line one.\nMail [hidden]\tthen',
    )
  })

  it('throws for something that is not text', () => {
    expect(() => hideContactDetails(4 as never)).toThrow('text must be a string')
  })

  it('names what it hid in plain words, and why', () => {
    expect(hiddenNotice(['email'])).toBe(
      'We hid an email address in your message. Contact details and payment links stay hidden until the contract is signed.',
    )
    expect(hiddenNotice(['phone', 'email'])).toBe(
      'We hid an email address and a phone number in your message. Contact details and payment links stay hidden until the contract is signed.',
    )
    expect(hiddenNotice(['payment', 'link', 'handle'])).toBe(
      'We hid a link, a messaging handle and payment details in your message. Contact details and payment links stay hidden until the contract is signed.',
    )
    expect(hiddenNotice([])).toBe('')
  })
})

describe('readEngagement', () => {
  it('reads an engagement before and after the contract', () => {
    expect(readEngagement(signedEngagement())).toEqual(signedEngagement())
    expect(readEngagement(preContract())).toEqual(preContract())
    expect(readEngagement(preContract({ status: 'cancelled' }))).not.toBe(null)
    const links = {
      repoUrl: 'https://code.example.org/r',
      trackerUrl: 'https://track.example.org/b',
    }
    expect(readEngagement(signedEngagement(links))).toMatchObject(links)
  })

  it('drops a stored link that no longer passes the link rules, not the whole Workroom', () => {
    for (const bad of ['http://code.example.org', 'https://code.example.org:8443/x', 4]) {
      expect(readEngagement(signedEngagement({ repoUrl: bad, trackerUrl: bad }))).toMatchObject({
        repoUrl: null,
        trackerUrl: null,
      })
    }
  })

  it.each([
    ['not a record', null],
    ['a bad id', signedEngagement({ id: 'a b' })],
    ['a bad org', signedEngagement({ clientOrgId: 'org_x' })],
    ['a bad developer', signedEngagement({ developerUserId: 'usr_x' })],
    ['a bad status', signedEngagement({ status: 'open' })],
    ['a bad source', signedEngagement({ source: 'other' })],
    ['a signed time that does not read', signedEngagement({ contractSignedAt: 'x' })],
    ['a dispute flag as text', signedEngagement({ disputeOpen: 'no' })],
    ['an active one with no contract', signedEngagement({ contractSignedAt: null })],
    [
      'a paused one with no contract',
      signedEngagement({ status: 'paused', contractSignedAt: null }),
    ],
    [
      'a completed one with no contract',
      signedEngagement({ status: 'completed', contractSignedAt: null }),
    ],
    ['a missing link field', { ...signedEngagement(), repoUrl: undefined }],
  ])('refuses %s', (_name, value) => {
    expect(readEngagement(value)).toBe(null)
  })
})

describe('workroomAccess', () => {
  it('lets the client’s members and the developer read and post', () => {
    for (const actor of [client, client2, developer]) {
      expect(ok(workroomAccess(signedEngagement(), ctx(actor)))).toEqual({
        canRead: true,
        canPost: true,
        side: actor.role,
        audit: null,
        event: null,
      })
    }
    expect(ok(workroomAccess(preContract(), ctx(client))).canPost).toBe(true)
  })

  it('lets them only read a cancelled engagement', () => {
    expect(ok(workroomAccess(preContract({ status: 'cancelled' }), ctx(developer)))).toMatchObject({
      canRead: true,
      canPost: false,
    })
  })

  it('refuses anyone else', () => {
    const message = 'Only people on this engagement can open its Workroom.'
    for (const actor of [
      outsider,
      otherDeveloper,
      { role: 'client', userId: 'usr_x', orgId: BUYER } as never,
      { role: 'boss', userId: CLIENT } as never,
    ]) {
      expect(problems(workroomAccess(signedEngagement(), ctx(actor)))).toEqual([
        { field: 'actor', message },
      ])
    }
    for (const actor of [scout, job]) {
      expect(problems(workroomAccess(signedEngagement(), ctx(actor)))).toEqual([
        { field: 'actor', message: 'Scout and other automated jobs have no access of their own.' },
      ])
    }
    expect(problems(workroomAccess(signedEngagement(), ctx(null as never)))).toEqual([
      { field: 'actor', message: 'Who is acting could not be read.' },
    ])
  })

  it('lets staff read, never post, for a dispute or an NXGP-led engagement, with a reason for the audit', () => {
    for (const e of [
      signedEngagement({ disputeOpen: true }),
      signedEngagement({ source: 'nxgp_led' }),
    ]) {
      expect(
        ok(workroomAccess(e, { ...ctx(staff), staffReason: 'Looking into the dispute.' })),
      ).toEqual({
        canRead: true,
        canPost: false,
        side: 'staff',
        audit: { userId: STAFF, reason: 'Looking into the dispute.', at: NOW },
        event: { type: 'workroom.staff_viewed', engagementId: 'eng_1' },
      })
    }
  })

  it('refuses staff otherwise, or without a reason', () => {
    expect(
      problems(workroomAccess(signedEngagement(), { ...ctx(staff), staffReason: 'Curious.' })),
    ).toEqual([
      {
        field: 'actor',
        message: 'Staff can open a Workroom for a dispute or an NXGP-led engagement only.',
      },
    ])
    const dispute = signedEngagement({ disputeOpen: true })
    for (const [reason, message] of [
      [undefined, 'The reason must be text.'],
      [' ', 'The reason is empty.'],
      [
        'x'.repeat(MAX_REASON_LENGTH + 1),
        `The reason must be ${MAX_REASON_LENGTH} characters or fewer.`,
      ],
    ] as const) {
      expect(problems(workroomAccess(dispute, { ...ctx(staff), staffReason: reason }))).toEqual([
        { field: 'staffReason', message },
      ])
    }
    expect(
      fields(workroomAccess(dispute, ctx({ role: 'staff', userId: 'usr_x' } as never))),
    ).toEqual(['actor'])
  })

  it('refuses an engagement that does not read, and throws without a context', () => {
    expect(problems(workroomAccess(null, ctx(client)))).toEqual([
      { field: 'engagement', message: 'The engagement could not be read.' },
    ])
    expect(() => workroomAccess(signedEngagement(), null as never)).toThrow(
      'context is required: the actor and now',
    )
    expect(() => workroomAccess(signedEngagement(), ctx(client, 'later'))).toThrow(
      'now must be an ISO timestamp string with a time zone, got later',
    )
  })

  it('names the Realtime channel for an engagement', () => {
    expect(realtimeChannel('eng_1')).toBe('workroom:eng_1')
    expect(() => realtimeChannel('a b')).toThrow('engagementId does not read')
  })
})

describe('postMessage', () => {
  const post = (
    e: unknown,
    over: object = {},
    thread: object = empty,
    actor: WorkroomActor = client,
    now = NOW,
  ) => postMessage(e, thread as never, input(over) as never, ctx(actor, now), settings)

  it('posts a message as it was written once the contract is signed', () => {
    const value = ok(post(signedEngagement(), { body: 'Mail a@b.example.com' }))
    expect(value.message).toEqual({
      engagementId: 'eng_1',
      authorId: CLIENT,
      body: 'Mail a@b.example.com',
      parentId: null,
      threadId: null,
      attachmentIds: [],
      hidden: [],
      wholeHidden: false,
      createdAt: NOW,
    })
    expect(value.notice).toBe(null)
    expect(value.hiddenOriginal).toBe(null)
    expect(value.flag).toBe(null)
    expect(value.event).toEqual({ type: 'workroom.message_posted', engagementId: 'eng_1' })
  })

  it('hides contact details before the contract is signed, and tells the sender why', () => {
    const value = ok(post(preContract(), { body: 'Mail a@b.example.com or call +1 415 555 0134' }))
    expect(value.message.body).toBe('Mail [hidden] or call [hidden]')
    expect(value.message.hidden).toEqual(['email', 'phone'])
    expect(value.notice).toBe(
      'We hid an email address and a phone number in your message. Contact details and payment links stay hidden until the contract is signed.',
    )
    // Nothing to hide: no notice.
    expect(ok(post(preContract(), { body: 'When can you start?' })).notice).toBe(null)
  })

  it('treats a contract signed in the future as not signed yet', () => {
    const later = preContract({ contractSignedAt: '2027-03-11T09:00:00.000Z' })
    expect(ok(post(later, { body: 'a@b.example.com' })).message.body).toBe(HIDDEN_TEXT)
  })

  it('raises one signal for staff when someone’s messages have had something hidden enough times', () => {
    const thread = (hiddenBefore: number, flaggedBefore = false) => ({
      ...empty,
      hiddenBefore,
      flaggedBefore,
    })
    expect(ok(post(preContract(), { body: 'a@b.example.com' }, thread(1))).flag).toBe(null)
    expect(ok(post(preContract(), { body: 'a@b.example.com' }, thread(2))).flag).toEqual({
      type: 'trust.flagged',
      reason: 'circumvention',
      engagementId: 'eng_1',
      userId: CLIENT,
    })
    // Once is enough: staff take it from there.
    expect(ok(post(preContract(), { body: 'a@b.example.com' }, thread(2, true))).flag).toBe(null)
    expect(ok(post(preContract(), { body: 'a@b.example.com' }, thread(7, true))).flag).toBe(null)
    // Past the setting and not flagged yet, as after the setting was lowered: flagged now.
    expect(ok(post(preContract(), { body: 'a@b.example.com' }, thread(7))).flag).toMatchObject({
      type: 'trust.flagged',
    })
    // Nothing hidden this time: no signal.
    expect(ok(post(preContract(), { body: 'Thanks!' }, thread(2))).flag).toBe(null)
  })

  it('keeps what was written, for staff only, when something was hidden', () => {
    const value = ok(post(preContract(), { body: 'Mail a@b.example.com\r\nnow' }))
    expect(value.hiddenOriginal).toBe('Mail a@b.example.com\nnow')
    expect(value.message.body).toBe('Mail [hidden]\nnow')
  })

  it('hides the whole message when hiding makes it too long to keep', () => {
    const body = 'a@b.co '.repeat(Math.floor(MAX_MESSAGE_LENGTH / 7))
    const value = ok(post(preContract(), { body }))
    expect(value.message.body).toBe(HIDDEN_MESSAGE)
    expect(value.message.wholeHidden).toBe(true)
    expect(value.notice).toBe(
      'We hid your message because it looked like it held an email address. Contact details and payment links stay hidden until the contract is signed.',
    )
  })

  it('replies in a thread, and a reply to a reply joins the same thread', () => {
    const root = message({ id: 'msg_1', threadId: 'msg_1' })
    const reply = message({ id: 'msg_2', parentId: 'msg_1', threadId: 'msg_1' })
    const thread = { ...empty, messages: [root, reply] }
    expect(ok(post(signedEngagement(), { parentId: 'msg_1' }, thread)).message).toMatchObject({
      parentId: 'msg_1',
      threadId: 'msg_1',
    })
    expect(ok(post(signedEngagement(), { parentId: 'msg_2' }, thread)).message).toMatchObject({
      parentId: 'msg_2',
      threadId: 'msg_1',
    })
  })

  it('refuses a reply to a message that is not in this Workroom', () => {
    const elsewhere = message({ id: 'msg_9', engagementId: 'eng_2', threadId: 'msg_9' })
    const thread = { ...empty, messages: [elsewhere, { nope: 1 }] }
    expect(problems(post(signedEngagement(), { parentId: 'msg_9' }, thread))).toEqual([
      { field: 'parentId', message: 'The message to reply to is not in this Workroom.' },
    ])
    expect(problems(post(signedEngagement(), { parentId: 'a b' }))).toEqual([
      { field: 'parentId', message: 'The message to reply to could not be read.' },
    ])
  })

  it('attaches files in this Workroom only, each once, up to the limit', () => {
    const files = [
      file({ id: 'f1' }),
      file({ id: 'f2' }),
      file({ id: 'f9', engagementId: 'eng_2', storagePath: 'workroom/eng_2/abcd1234' }),
    ]
    const thread = { ...empty, files }
    expect(
      ok(post(signedEngagement(), { attachmentIds: ['f1', 'f2'] }, thread)).message.attachmentIds,
    ).toEqual(['f1', 'f2'])
    expect(
      problems(post(signedEngagement(), { attachmentIds: ['f1', 'f1', 'f9', 'a b'] }, thread)),
    ).toEqual([
      { field: 'attachmentIds[1]', message: 'This file is listed twice or does not read.' },
      { field: 'attachmentIds[2]', message: 'This file is not in this Workroom.' },
      { field: 'attachmentIds[3]', message: 'This file is listed twice or does not read.' },
    ])
    const many = Array.from({ length: MAX_ATTACHMENTS + 1 }, (_, i) => `f${i}`)
    expect(problems(post(signedEngagement(), { attachmentIds: many }, thread))).toEqual([
      {
        field: 'attachmentIds',
        message: `attachmentIds must list ${MAX_ATTACHMENTS} files or fewer.`,
      },
    ])
    expect(fields(post(signedEngagement(), { attachmentIds: null }))).toEqual(['attachmentIds'])
  })

  it.each([
    ['', 'The message is empty.'],
    ['   ', 'The message is empty.'],
    [4, 'The message must be text.'],
    [
      'x'.repeat(MAX_MESSAGE_LENGTH + 1),
      `The message must be ${MAX_MESSAGE_LENGTH} characters or fewer.`,
    ],
    ['Hi\u202e', 'The message holds characters that are hidden or that change how the text reads.'],
    ['Hi\0', 'The message holds characters that are hidden or that change how the text reads.'],
  ])('refuses the body %j', (body, message) => {
    expect(problems(post(signedEngagement(), { body }))).toEqual([{ field: 'body', message }])
  })

  it('accepts line breaks, tabs, emoji and other scripts, and keeps one kind of line break', () => {
    const value = ok(post(signedEngagement(), { body: 'Line one\r\nLine two\tok 👩‍💻 क्‍ष' }))
    expect(value.message.body).toBe('Line one\nLine two\tok 👩‍💻 क्‍ष')
    expect(post(signedEngagement(), { body: 'x'.repeat(MAX_MESSAGE_LENGTH) }).ok).toBe(true)
  })

  it('lists every problem at once', () => {
    expect(
      fields(post(signedEngagement(), { body: '', parentId: 'a b', attachmentIds: 'x' })),
    ).toEqual(['body', 'parentId', 'attachmentIds'])
  })

  it('refuses staff, Scout, outsiders and a cancelled engagement', () => {
    expect(problems(post(signedEngagement({ disputeOpen: true }), {}, empty, staff))).toEqual([
      { field: 'actor', message: 'Staff can read this Workroom but not post in it.' },
    ])
    expect(fields(post(signedEngagement(), {}, empty, scout))).toEqual(['actor'])
    expect(fields(post(signedEngagement(), {}, empty, outsider))).toEqual(['actor'])
    expect(problems(post(preContract({ status: 'cancelled' })))).toEqual([
      {
        field: 'engagement',
        message: 'The engagement was cancelled, so the Workroom can be read but not posted in.',
      },
    ])
  })

  it('refuses a Workroom or message that does not read', () => {
    expect(problems(post(signedEngagement(), {}, null as never))).toEqual([
      { field: 'thread', message: 'The Workroom could not be read.' },
    ])
    expect(
      fields(post(signedEngagement(), {}, { messages: null, files: [], hiddenBefore: 0 } as never)),
    ).toEqual(['thread'])
    for (const hiddenBefore of [-1, 1.5, '2', undefined]) {
      expect(
        problems(post(signedEngagement(), {}, { messages: [], files: [], hiddenBefore } as never)),
      ).toEqual([
        {
          field: 'hiddenBefore',
          message: 'How often this person’s messages had something hidden could not be read.',
        },
      ])
    }
    expect(
      problems(postMessage(signedEngagement(), empty, null as never, ctx(client), settings)),
    ).toEqual([{ field: 'message', message: 'The message could not be read.' }])
    expect(fields(post(null))).toEqual(['engagement'])
    expect(() =>
      postMessage(signedEngagement(), empty, input(), ctx(client), {
        ...settings,
        flagAfterHidden: 0,
      }),
    ).toThrow(RangeError)
  })
})

describe('files', () => {
  const add = (e: unknown, over: object = {}, actor: WorkroomActor = developer) =>
    addFile(
      e,
      {
        name: 'spec.pdf',
        sizeBytes: 100,
        contentType: 'application/pdf',
        key: 'abcd1234',
        ...over,
      } as never,
      ctx(actor),
      settings,
    )

  it('adds a file under a private path for the engagement, waiting for the virus scan', () => {
    const value = ok(add(signedEngagement()))
    expect(value.file).toEqual({
      engagementId: 'eng_1',
      uploadedBy: DEV,
      name: 'spec.pdf',
      sizeBytes: 100,
      contentType: 'application/pdf',
      storagePath: 'workroom/eng_1/abcd1234',
      addedAt: NOW,
      scan: 'pending',
    })
    expect(value.event).toEqual({ type: 'workroom.file_added', engagementId: 'eng_1' })
    expect(ok(add(signedEngagement(), {}, client)).file.uploadedBy).toBe(CLIENT)
  })

  it('shares files once the contract is signed', () => {
    expect(problems(add(preContract()))).toEqual([
      { field: 'file', message: 'Files can be shared once the contract is signed.' },
    ])
  })

  it.each([
    [{ name: '../secret' }, 'name'],
    [{ name: 'a/b.pdf' }, 'name'],
    [{ name: 'a\\b.pdf' }, 'name'],
    [{ name: 'c:spec.pdf' }, 'name'],
    [{ name: '..' }, 'name'],
    [{ name: ' spec.pdf' }, 'name'],
    [{ name: 'spec.pdf ' }, 'name'],
    [{ name: 'a\nb.pdf' }, 'name'],
    [{ name: '' }, 'name'],
    [{ name: 'x'.repeat(MAX_FILE_NAME_LENGTH + 1) }, 'name'],
    [{ name: 'spec\u202efdp.exe' }, 'name'],
    [{ sizeBytes: 0 }, 'sizeBytes'],
    [{ sizeBytes: 1_000_001 }, 'sizeBytes'],
    [{ sizeBytes: 1.5 }, 'sizeBytes'],
    [{ contentType: 'pdf' }, 'contentType'],
    [{ contentType: 'Application/PDF' }, 'contentType'],
    [{ contentType: null }, 'contentType'],
    [{ key: 'short' }, 'key'],
    [{ key: '../../etc' }, 'key'],
    [{ key: 'x'.repeat(65) }, 'key'],
  ])('refuses %j', (over, field) => {
    expect(fields(add(signedEngagement(), over))).toEqual([field])
  })

  it('says how to fix a name or size', () => {
    expect(problems(add(signedEngagement(), { name: 'a/b' }))[0]?.message).toBe(
      'The file name must be a plain name, without slashes, line breaks, tabs or the characters :*?"<>|.',
    )
    expect(problems(add(signedEngagement(), { sizeBytes: 0 }))[0]?.message).toBe(
      'The file must be 1 to 1000000 bytes.',
    )
  })

  it('accepts a file at its edges', () => {
    expect(add(signedEngagement(), { sizeBytes: 1_000_000 }).ok).toBe(true)
    expect(add(signedEngagement(), { name: 'x'.repeat(MAX_FILE_NAME_LENGTH) }).ok).toBe(true)
    expect(
      add(signedEngagement(), {
        name: 'Plan v2 (final).docx',
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }).ok,
    ).toBe(true)
    expect(add(signedEngagement(), { key: 'a'.repeat(64) }).ok).toBe(true)
  })

  it('refuses staff and Scout', () => {
    expect(fields(add(signedEngagement({ disputeOpen: true }), {}, staff))).toEqual(['actor'])
    expect(fields(add(signedEngagement(), {}, scout))).toEqual(['actor'])
    expect(problems(addFile(signedEngagement(), null as never, ctx(developer), settings))).toEqual([
      { field: 'file', message: 'The file could not be read.' },
    ])
  })

  it('lets only the people on the engagement read a file', () => {
    for (const actor of [client, client2, developer]) {
      expect(canReadFile(file(), signedEngagement(), ctx(actor)).ok).toBe(true)
    }
    for (const actor of [outsider, otherDeveloper, scout]) {
      expect(fields(canReadFile(file(), signedEngagement(), ctx(actor)))).toEqual(['actor'])
    }
    // Staff, with a reason, for a dispute.
    expect(
      canReadFile(file(), signedEngagement({ disputeOpen: true }), {
        ...ctx(staff),
        staffReason: 'Dispute evidence.',
      }).ok,
    ).toBe(true)
    expect(
      fields(canReadFile(file(), signedEngagement(), { ...ctx(staff), staffReason: 'Curious.' })),
    ).toEqual(['actor'])
  })

  it('refuses a file of another engagement, or one that does not read', () => {
    const other = file({ engagementId: 'eng_2', storagePath: 'workroom/eng_2/abcd1234' })
    expect(problems(canReadFile(other, signedEngagement(), ctx(client)))).toEqual([
      { field: 'file', message: 'This file is not in this Workroom.' },
    ])
    for (const bad of [
      null,
      file({ storagePath: 'workroom/eng_2/abcd1234' }),
      file({ sizeBytes: 0 }),
      file({ addedAt: 'x' }),
    ]) {
      expect(problems(canReadFile(bad, signedEngagement(), ctx(client)))).toEqual([
        { field: 'file', message: 'The file could not be read.' },
      ])
    }
    expect(fields(canReadFile(file(), null, ctx(client)))).toEqual(['file'])
  })
})

describe('setLinks', () => {
  const links = {
    repoUrl: 'https://code.example.org/team/app',
    trackerUrl: 'https://track.example.org/board',
  }

  it('sets and clears the repo and tracker links once the contract is signed', () => {
    for (const actor of [developer, client]) {
      const value = ok(setLinks(signedEngagement(), links, ctx(actor)))
      expect(value.engagement).toMatchObject(links)
      expect(value.event).toEqual({ type: 'workroom.links_changed', engagementId: 'eng_1' })
    }
    const withLinks = signedEngagement(links)
    expect(
      ok(setLinks(withLinks, { ...links, trackerUrl: null }, ctx(developer))).engagement.trackerUrl,
    ).toBe(null)
    expect(problems(setLinks(withLinks, links, ctx(developer)))).toEqual([
      { field: 'links', message: 'Nothing in the links changed.' },
    ])
  })

  it('waits for the contract', () => {
    expect(problems(setLinks(preContract(), links, ctx(developer)))).toEqual([
      { field: 'links', message: 'Links can be added once the contract is signed.' },
    ])
  })

  it.each([
    ['http://code.example.org', 'The link must start with https://.'],
    ['https://localhost/app', 'The link must point at a public site.'],
    ['https://code.example.org:8443/app', 'The link must point at a public site.'],
    ['https://10.0.0.1/app', 'The link must point at a public site.'],
    ['https://user:pass@code.example.org', 'The link must not hold a name or password.'],
    ['https://intranet.corp/app', 'The link must point at a public site.'],
    ['https://', 'The link must be a link.'],
    [4, 'The link must be a link.'],
    [`https://code.example.org/${'x'.repeat(2048)}`, 'The link must be a link.'],
  ])('refuses the link %j', (repoUrl, message) => {
    expect(problems(setLinks(signedEngagement(), { ...links, repoUrl }, ctx(developer)))).toEqual([
      { field: 'repoUrl', message },
    ])
  })

  it('refuses staff and Scout, and links that do not read', () => {
    expect(fields(setLinks(signedEngagement({ disputeOpen: true }), links, ctx(staff)))).toEqual([
      'actor',
    ])
    expect(fields(setLinks(signedEngagement(), links, ctx(scout)))).toEqual(['actor'])
    expect(fields(setLinks(signedEngagement(), null as never, ctx(developer)))).toEqual(['links'])
  })
})

describe('milestoneList', () => {
  const row = (id: string, position: number, status = 'submitted', over: object = {}) => ({
    id,
    engagementId: 'eng_1',
    title: `Milestone ${id}`,
    status,
    position,
    dueDate: '2027-04-30',
    ...over,
  })

  it('lists milestones in the order of the plan, with due dates and counts by status', () => {
    const value = ok(
      milestoneList('eng_1', [
        row('c', 3, 'draft', { dueDate: null }),
        row('a', 1, 'approved'),
        row('b', 2),
      ]),
    )
    expect(value.milestones.map((m) => m.id)).toEqual(['a', 'b', 'c'])
    expect(value.milestones[0]).toEqual({
      id: 'a',
      title: 'Milestone a',
      status: 'approved',
      position: 1,
      dueDate: '2027-04-30',
    })
    expect(value.milestones[2]?.dueDate).toBe(null)
    expect(value.counts).toEqual({ approved: 1, submitted: 1, draft: 1 })
    expect(ok(milestoneList('eng_1', []))).toEqual({ milestones: [], counts: {} })
    for (const status of ['funded', 'changes_requested', 'released', 'disputed']) {
      expect(milestoneList('eng_1', [row('a', 1, status)]).ok).toBe(true)
    }
  })

  it('fails rather than show the list wrong', () => {
    const message = 'This milestone could not be read.'
    for (const bad of [
      [row('a', 1), row('a', 2)],
      [row('a', 1), row('b', 1)],
      [row('a', 1, 'submitted', { engagementId: 'eng_2' })],
      [row('a', 0)],
      [row('a', 1, 'Submitted!')],
      [row('a', 1, 'waiting')],
      [row('a', 1, 'draft', { dueDate: '2027-02-30' })],
      [row('a', 1, 'draft', { dueDate: undefined })],
      [row('a', 1, 'draft', { title: ' ' })],
      [null],
    ]) {
      expect(problems(milestoneList('eng_1', bad)).map((p) => p.message)).toContain(message)
    }
    expect(problems(milestoneList('eng_1', null as never))).toEqual([
      { field: 'milestones', message: 'The milestones could not be read.' },
    ])
    expect(() => milestoneList('a b', [])).toThrow('engagementId does not read')
  })
})

describe('the weekly status note', () => {
  const sources = {
    messages: ['msg_1', 'msg_2'],
    commits: ['abc1234', 'deadbeef0001', 'abc1234'],
    pullRequests: ['52', '53'],
    milestones: ['ms_1'],
  }
  const draft = {
    text: 'Finished the sync and opened the review.',
    cites: [
      { kind: 'commit', id: 'abc1234' },
      { kind: 'pull_request', id: '52' },
      { kind: 'milestone', id: 'ms_1' },
    ],
  }
  const scoutDraft = (
    over: object = {},
    existing: unknown = null,
    e: unknown = signedEngagement(),
  ) => draftStatusNote(e, '2027-03-08', sources, { ...draft, ...over }, existing, ctx(scout))
  const drafted = (): StatusNote => ok(scoutDraft()).note

  it('is drafted by Scout from the week’s sources, marked as AI-drafted, with what it drew on', () => {
    const value = ok(scoutDraft())
    expect(value.note).toEqual({
      engagementId: 'eng_1',
      weekStart: '2027-03-08',
      text: draft.text,
      cites: draft.cites,
      sourceCounts: { messages: 2, commits: 2, pullRequests: 2, milestones: 1 },
      aiDrafted: true,
      draftedAt: NOW,
      editedBy: null,
      editedAt: null,
      sharedBy: null,
      sharedAt: null,
    })
    expect(value.event).toEqual({ type: 'workroom.note_drafted', engagementId: 'eng_1' })
  })

  it('is drafted by Scout only', () => {
    for (const actor of [developer, client, staff, job]) {
      expect(
        problems(
          draftStatusNote(signedEngagement(), '2027-03-08', sources, draft, null, ctx(actor)),
        ),
      ).toEqual([
        { field: 'actor', message: 'Only Scout drafts the weekly note. The developer edits it.' },
      ])
    }
  })

  it('can be drafted again over Scout’s own draft, never over one the developer edited or shared', () => {
    expect(scoutDraft({ text: 'Again.' }, drafted()).ok).toBe(true)
    const edited = { ...drafted(), editedBy: DEV, editedAt: NOW }
    const shared = { ...drafted(), sharedBy: DEV, sharedAt: NOW }
    for (const existing of [edited, shared]) {
      expect(problems(scoutDraft({}, existing))).toEqual([
        {
          field: 'existing',
          message:
            'The developer has edited or shared this week’s note, so Scout doesn’t replace it.',
        },
      ])
    }
    for (const existing of [
      { nope: 1 },
      { ...drafted(), weekStart: '2027-03-01' },
      { ...drafted(), engagementId: 'eng_2' },
    ]) {
      expect(problems(scoutDraft({}, existing))).toEqual([
        { field: 'existing', message: 'The week’s note could not be read.' },
      ])
    }
  })

  it('cites only what Scout was given for the week', () => {
    const d = (cites: unknown) => scoutDraft({ cites })
    expect(problems(d([{ kind: 'commit', id: 'fff9999' }]))).toEqual([
      {
        field: 'cites[0]',
        message: 'This is not one of the week’s messages, commits, pull requests or milestones.',
      },
    ])
    expect(
      problems(
        d([
          { kind: 'message', id: 'msg_1' },
          { kind: 'message', id: 'msg_1' },
        ]),
      ),
    ).toEqual([{ field: 'cites[1]', message: 'This is cited already.' }])
    expect(problems(d([{ kind: 'milestone', id: 'msg_1' }]))[0]?.field).toBe('cites[0]')
    expect(problems(d([{ kind: 'pull_request', id: '99' }]))[0]?.field).toBe('cites[0]')
    expect(problems(d([{ kind: 'file', id: 'f1' }]))[0]?.message).toBe(
      'This must be a message, a commit, a pull request or a milestone.',
    )
    expect(problems(d([{ kind: 'commit', id: 'abc1234', extra: 1 }]))[0]?.field).toBe('cites[0]')
    expect(problems(d([{ kind: 'commit', id: '' }]))[0]?.field).toBe('cites[0]')
    expect(problems(d([]))).toEqual([
      {
        field: 'cites',
        message: `The note must cite 1 to ${MAX_CITES} messages, commits, pull requests or milestones.`,
      },
    ])
    expect(fields(d(null))).toEqual(['cites'])
  })

  it('refuses text that does not read', () => {
    for (const [text, message] of [
      ['', 'The note is empty.'],
      ['x'.repeat(MAX_NOTE_LENGTH + 1), `The note must be ${MAX_NOTE_LENGTH} characters or fewer.`],
      ['ok\u202e', 'The note holds characters that are hidden or that change how the text reads.'],
    ] as const) {
      expect(problems(scoutDraft({ text }))).toEqual([{ field: 'text', message }])
    }
  })

  it('is for a Monday that has come, no earlier than the week the contract was signed', () => {
    const at = (week: string, e: unknown = signedEngagement()) =>
      draftStatusNote(e, week, sources, draft, null, ctx(scout))
    expect(problems(at('2027-03-09'))).toEqual([
      { field: 'weekStart', message: 'weekStart must be a Monday, such as 2027-03-01.' },
    ])
    expect(problems(at('2027-03-15'))).toEqual([
      { field: 'weekStart', message: 'This week has not started yet.' },
    ])
    // Signed on Monday Mar 1: that week counts, the week before does not.
    expect(at('2027-03-01').ok).toBe(true)
    expect(problems(at('2027-02-22'))).toEqual([
      { field: 'weekStart', message: 'This week is before the contract was signed.' },
    ])
    expect(fields(at('2001-01-01'))).toEqual(['weekStart'])
    // Signed on a Sunday: the week that holds that Sunday counts.
    const sunday = signedEngagement({ contractSignedAt: '2027-03-07T22:00:00.000Z' })
    expect(at('2027-03-01', sunday).ok).toBe(true)
    expect(fields(at('2027-02-22', sunday))).toEqual(['weekStart'])
  })

  it('needs a signed contract and an engagement that is not cancelled', () => {
    expect(problems(scoutDraft({}, null, preContract()))).toEqual([
      { field: 'engagement', message: 'A weekly note starts once the contract is signed.' },
    ])
    const cancelled = signedEngagement({ status: 'cancelled' })
    expect(problems(scoutDraft({}, null, cancelled))).toEqual([
      {
        field: 'engagement',
        message: 'The engagement was cancelled, so no more weekly notes are written.',
      },
    ])
    expect(
      fields(
        editStatusNote(drafted(), cancelled, sources, { ...draft, text: 'x' }, ctx(developer)),
      ),
    ).toEqual(['engagement'])
    expect(fields(shareStatusNote(drafted(), cancelled, ctx(developer)))).toEqual(['engagement'])
    expect(fields(scoutDraft({}, null, null))).toEqual(['engagement'])
  })

  it('refuses sources that do not read', () => {
    for (const bad of [
      null,
      { ...sources, commits: ['not a sha'] },
      { ...sources, messages: ['a b'] },
      { ...sources, milestones: null },
      { ...sources, pullRequests: undefined },
      { ...sources, pullRequests: ['#52'] },
    ]) {
      expect(
        problems(
          draftStatusNote(signedEngagement(), '2027-03-08', bad as never, draft, null, ctx(scout)),
        ),
      ).toEqual([
        {
          field: 'sources',
          message: 'The week’s messages, commits, pull requests and milestones could not be read.',
        },
      ])
    }
    expect(
      fields(
        draftStatusNote(signedEngagement(), '2027-03-08', sources, null as never, null, ctx(scout)),
      ),
    ).toEqual(['note'])
  })

  it('counts the sources again when the developer edits, so the counts match what was cited from', () => {
    const later = { ...sources, commits: [...sources.commits, 'def5678'] }
    const value = ok(
      editStatusNote(
        drafted(),
        signedEngagement(),
        later,
        { text: 'Sync done.', cites: [{ kind: 'commit', id: 'def5678' }] },
        ctx(developer),
      ),
    )
    expect(value.note.sourceCounts).toEqual({
      messages: 2,
      commits: 3,
      pullRequests: 2,
      milestones: 1,
    })
  })

  it('is edited by the developer and stays marked as AI-drafted', () => {
    const value = ok(
      editStatusNote(
        drafted(),
        signedEngagement(),
        sources,
        { text: 'Sync done.', cites: [{ kind: 'commit', id: 'abc1234' }] },
        ctx(developer),
      ),
    )
    expect(value.note).toMatchObject({
      text: 'Sync done.',
      aiDrafted: true,
      editedBy: DEV,
      editedAt: NOW,
      sharedAt: null,
    })
    expect(value.note.sourceCounts).toEqual(drafted().sourceCounts)
    expect(value.event).toEqual({ type: 'workroom.note_edited', engagementId: 'eng_1' })
    expect(
      problems(editStatusNote(drafted(), signedEngagement(), sources, draft, ctx(developer))),
    ).toEqual([{ field: 'note', message: 'Nothing in the note changed.' }])
    expect(
      fields(
        editStatusNote(
          drafted(),
          signedEngagement(),
          sources,
          { ...draft, cites: [{ kind: 'commit', id: 'fff9999' }] },
          ctx(developer),
        ),
      ),
    ).toEqual(['cites[0]'])
    expect(
      fields(editStatusNote(drafted(), signedEngagement(), null as never, draft, ctx(developer))),
    ).toEqual(['sources'])
    expect(
      fields(editStatusNote(drafted(), signedEngagement(), sources, null as never, ctx(developer))),
    ).toEqual(['note'])
  })

  it('is edited and shared by the developer only', () => {
    const message = 'Only the developer edits and shares the weekly note.'
    for (const actor of [client, staff, scout, otherDeveloper, null as never]) {
      expect(
        problems(
          editStatusNote(
            drafted(),
            signedEngagement(),
            sources,
            { ...draft, text: 'x' },
            ctx(actor),
          ),
        ),
      ).toEqual([{ field: 'actor', message }])
      expect(problems(shareStatusNote(drafted(), signedEngagement(), ctx(actor)))).toEqual([
        { field: 'actor', message },
      ])
    }
  })

  it('is shared as drafted or edited, and is then fixed', () => {
    const shared = ok(shareStatusNote(drafted(), signedEngagement(), ctx(developer)))
    expect(shared.note).toMatchObject({ sharedBy: DEV, sharedAt: NOW, aiDrafted: true })
    expect(shared.event).toEqual({ type: 'workroom.note_shared', engagementId: 'eng_1' })
    expect(problems(shareStatusNote(shared.note, signedEngagement(), ctx(developer)))).toEqual([
      { field: 'note', message: 'This note was shared, so it can no longer change.' },
    ])
    expect(
      fields(
        editStatusNote(
          shared.note,
          signedEngagement(),
          sources,
          { ...draft, text: 'x' },
          ctx(developer),
        ),
      ),
    ).toEqual(['note'])
  })

  it('refuses a stored note that does not read, or is about another engagement', () => {
    expect(
      problems(
        shareStatusNote(
          { ...drafted(), engagementId: 'eng_2' },
          signedEngagement(),
          ctx(developer),
        ),
      ),
    ).toEqual([{ field: 'note', message: 'This note is not about this engagement.' }])
    for (const bad of [
      { aiDrafted: false },
      { weekStart: '2027-03-09' },
      { editedBy: DEV, editedAt: null },
      { sharedBy: null, sharedAt: NOW },
      { draftedAt: 'x' },
      { cites: [null] },
      { cites: [] },
      {
        cites: [
          { kind: 'commit', id: 'abc1234' },
          { kind: 'commit', id: 'abc1234' },
        ],
      },
      { text: '' },
      { text: 4 },
      { sourceCounts: null },
      { sourceCounts: { messages: -1, commits: 0, pullRequests: 0, milestones: 0 } },
    ]) {
      expect(
        fields(
          shareStatusNote({ ...drafted(), ...bad } as never, signedEngagement(), ctx(developer)),
        ),
      ).toEqual(['note'])
      expect(
        fields(viewStatusNote({ ...drafted(), ...bad }, signedEngagement(), ctx(developer))),
      ).toEqual(['note'])
    }
    expect(
      fields(shareStatusNote({ nope: 1 } as never, signedEngagement(), ctx(developer))),
    ).toEqual(['note'])
  })

  it('is seen by the client only once shared, always marked as AI-drafted, with what it drew on', () => {
    expect(problems(viewStatusNote(drafted(), signedEngagement(), ctx(client)))).toEqual([
      { field: 'note', message: 'The developer has not shared this note yet.' },
    ])
    expect(ok(viewStatusNote(drafted(), signedEngagement(), ctx(developer))).note).toEqual({
      weekStart: '2027-03-08',
      text: draft.text,
      cites: draft.cites,
      sourceCounts: { messages: 2, commits: 2, pullRequests: 2, milestones: 1 },
      aiDrafted: true,
      edited: false,
      shared: false,
    })
    const shared = ok(shareStatusNote(drafted(), signedEngagement(), ctx(developer))).note
    expect(ok(viewStatusNote(shared, signedEngagement(), ctx(client))).note).toMatchObject({
      aiDrafted: true,
      shared: true,
    })
    expect(
      viewStatusNote(shared, signedEngagement({ disputeOpen: true }), {
        ...ctx(staff),
        staffReason: 'Dispute.',
      }).ok,
    ).toBe(true)
    expect(fields(viewStatusNote(shared, signedEngagement(), ctx(outsider)))).toEqual(['actor'])
    expect(fields(viewStatusNote(shared, signedEngagement({ id: 'eng_2' }), ctx(client)))).toEqual([
      'note',
    ])
    expect(fields(viewStatusNote(null, signedEngagement(), ctx(client)))).toEqual(['note'])
  })
})

describe('emailsDue', () => {
  const recipient = (userId: UserId, over: object = {}) => ({
    userId,
    emailOn: true,
    lastReadAt: at(600),
    lastEmailedAt: null,
    ...over,
  })
  const msg = (id: string, authorId: UserId, minutesAgo: number, threadId = 'msg_a') =>
    message({ id, authorId, createdAt: at(minutesAgo), threadId })

  it('waits after the first unread message, so a burst becomes one email', () => {
    const messages = [msg('m1', DEV, 9), msg('m2', DEV, 5)]
    expect(emailsDue(signedEngagement(), messages, [recipient(CLIENT)], NOW, settings).due).toEqual(
      [],
    )
    const later = [msg('m1', DEV, 10), msg('m2', DEV, 5, 'msg_b'), msg('m3', DEV, 1, 'msg_b')]
    expect(emailsDue(signedEngagement(), later, [recipient(CLIENT)], NOW, settings).due).toEqual([
      {
        userId: CLIENT,
        engagementId: 'eng_1',
        unread: 3,
        threads: 2,
        firstAt: at(10),
        lastAt: at(1),
      },
    ])
  })

  it('does not email anyone about their own messages, or what they have read', () => {
    const messages = [msg('m1', DEV, 30)]
    const due = emailsDue(
      signedEngagement(),
      messages,
      [recipient(DEV), recipient(CLIENT, { lastReadAt: at(20) })],
      NOW,
      settings,
    ).due
    expect(due).toEqual([])
  })

  it('does not email someone who turned it off, or who was emailed within the gap', () => {
    const messages = [msg('m1', DEV, 30)]
    expect(
      emailsDue(
        signedEngagement(),
        messages,
        [recipient(CLIENT, { emailOn: false })],
        NOW,
        settings,
      ).due,
    ).toEqual([])
    expect(
      emailsDue(
        signedEngagement(),
        messages,
        [recipient(CLIENT, { lastEmailedAt: at(59) })],
        NOW,
        settings,
      ).due,
    ).toEqual([])
  })

  it('counts only messages after the last email', () => {
    const messages = [msg('m1', DEV, 120), msg('m2', DEV, 30)]
    const due = emailsDue(
      signedEngagement(),
      messages,
      [recipient(CLIENT, { lastEmailedAt: at(60) })],
      NOW,
      settings,
    ).due
    expect(due).toEqual([
      {
        userId: CLIENT,
        engagementId: 'eng_1',
        unread: 1,
        threads: 1,
        firstAt: at(30),
        lastAt: at(30),
      },
    ])
    // Never read and never emailed: everything counts.
    const fresh = emailsDue(
      signedEngagement(),
      messages,
      [recipient(CLIENT, { lastReadAt: null })],
      NOW,
      settings,
    ).due
    expect(fresh[0]?.unread).toBe(2)
  })

  it('emails each person who needs it, and holds no message text', () => {
    const messages = [msg('m1', DEV, 30, 'msg_a'), msg('m2', CLIENT, 25, 'msg_a')]
    const due = emailsDue(
      signedEngagement(),
      messages,
      [recipient(CLIENT), recipient(CLIENT_2), recipient(DEV)],
      NOW,
      settings,
    ).due
    expect(due.map((d) => [d.userId, d.unread])).toEqual([
      [CLIENT, 1],
      [CLIENT_2, 2],
      [DEV, 1],
    ])
    expect(JSON.stringify(due)).not.toContain('Hello there')
  })

  it('lists rows that do not read, and keeps the rest', () => {
    const messages = [
      msg('m1', DEV, 30),
      { nope: 1 },
      message({ id: 'm9', engagementId: 'eng_2', createdAt: at(30) }),
      msg('m8', DEV, -60),
    ]
    const recipients = [
      recipient(CLIENT),
      recipient(CLIENT),
      { userId: 'usr_x', emailOn: true, lastReadAt: null, lastEmailedAt: null },
      recipient(CLIENT_2, { lastReadAt: 'x' }),
    ]
    const result = emailsDue(signedEngagement(), messages, recipients, NOW, settings)
    expect(result.failures).toEqual([
      { field: 'messages', index: 1 },
      { field: 'messages', index: 2 },
      { field: 'messages', index: 3 },
      { field: 'recipients', index: 1 },
      { field: 'recipients', index: 2 },
      { field: 'recipients', index: 3 },
    ])
    expect(result.due.map((d) => d.userId)).toEqual([CLIENT])
  })

  it('throws for bad settings, now, engagement or lists', () => {
    expect(() =>
      emailsDue(signedEngagement(), [], [], NOW, { ...settings, emailGapMinutes: 0 }),
    ).toThrow(RangeError)
    expect(() => emailsDue(signedEngagement(), [], [], 'later', settings)).toThrow(RangeError)
    expect(() => emailsDue(null, [], [], NOW, settings)).toThrow('engagement does not read')
    expect(() => emailsDue(signedEngagement(), null as never, [], NOW, settings)).toThrow(
      'messages must be a list',
    )
    expect(() => emailsDue(signedEngagement(), [], null as never, NOW, settings)).toThrow(
      'recipients must be a list',
    )
  })
})

describe('what Scout and other jobs can not do', () => {
  it.each([
    ['open a Workroom', () => workroomAccess(signedEngagement(), ctx(scout))],
    ['post a message', () => postMessage(signedEngagement(), empty, input(), ctx(scout), settings)],
    [
      'add a file',
      () =>
        addFile(
          signedEngagement(),
          { name: 'a.pdf', sizeBytes: 1, contentType: 'application/pdf', key: 'abcd1234' },
          ctx(scout),
          settings,
        ),
    ],
    ['read a file', () => canReadFile(file(), signedEngagement(), ctx(scout))],
    [
      'set links',
      () => setLinks(signedEngagement(), { repoUrl: null, trackerUrl: null }, ctx(scout)),
    ],
    [
      'edit the weekly note',
      () =>
        editStatusNote(
          {} as never,
          signedEngagement(),
          { messages: [], commits: [], pullRequests: [], milestones: [] },
          { text: 'x', cites: [] },
          ctx(scout),
        ),
    ],
    ['share the weekly note', () => shareStatusNote({} as never, signedEngagement(), ctx(scout))],
  ])('refuses to %s', (_name, act) => {
    const result = act()
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.problems.map((p) => p.field)).toEqual(['actor'])
  })
})

describe('the whole flow', () => {
  it('goes from pre-contract messages to a shared weekly note', () => {
    // Before the contract, contact details are hidden and both sides are told.
    const pre = preContract()
    const first = ok(
      postMessage(
        pre,
        empty,
        input({ body: 'Write to me at a@b.example.com' }),
        ctx(client),
        settings,
      ),
    )
    expect(first.message.body).toBe('Write to me at [hidden]')
    const saved = { ...first.message, id: 'msg_1', threadId: 'msg_1' }
    expect(messageNotice(saved, CLIENT)).toContain('We hid an email address in your message.')
    expect(messageNotice(saved, DEV)).toContain('An email address in this message was hidden.')
    expect(
      addFile(
        pre,
        { name: 'a.pdf', sizeBytes: 1, contentType: 'application/pdf', key: 'abcd1234' },
        ctx(developer),
        settings,
      ).ok,
    ).toBe(false)
    // The contract is signed: messages and files go through as written.
    const e = signedEngagement()
    expect(
      ok(postMessage(e, empty, input({ body: 'a@b.example.com' }), ctx(client), settings)).message
        .body,
    ).toBe('a@b.example.com')
    const added = ok(
      addFile(
        e,
        { name: 'plan.pdf', sizeBytes: 10, contentType: 'application/pdf', key: 'abcd1234' },
        ctx(developer),
        settings,
      ),
    )
    const stored = { ...added.file, id: 'f1' }
    expect(fields(canReadFile(stored, e, ctx(client)))).toEqual(['file'])
    const clean = ok(recordScan(stored, 'clean', ctx({ role: 'system', id: SCAN_JOB }))).file
    expect(canReadFile(clean, e, ctx(client)).ok).toBe(true)
    // Scout drafts the note; the developer edits and shares it; the client sees it.
    const sources = { messages: ['msg_1'], commits: ['abc1234'], pullRequests: [], milestones: [] }
    let note = ok(
      draftStatusNote(
        e,
        '2027-03-08',
        sources,
        { text: 'Sync done.', cites: [{ kind: 'commit', id: 'abc1234' }] },
        null,
        ctx(scout),
      ),
    ).note
    note = ok(
      editStatusNote(
        note,
        e,
        sources,
        {
          text: 'Sync done, review next.',
          cites: [
            { kind: 'commit', id: 'abc1234' },
            { kind: 'message', id: 'msg_1' },
          ],
        },
        ctx(developer),
      ),
    ).note
    note = ok(shareStatusNote(note, e, ctx(developer))).note
    expect(ok(viewStatusNote(note, e, ctx(client))).note).toMatchObject({
      aiDrafted: true,
      edited: true,
      shared: true,
      text: 'Sync done, review next.',
    })
  })
})

describe('fixes from review', () => {
  it.each([
    ['df.to_csv() v1.2 . 2027-03-01 415_555_2270 . 10:30 fine', 'df.to_csv() v[hidden] fine'],
    // A date or time next to the number could be part of it, so it goes too.
    ['due 2027-03-01 415 555 2270', 'due [hidden]'],
    ['at 10:30 415 555 2270', 'at [hidden]'],
    ['ref 123 415 555 2270', 'ref [hidden]'],
    ['2019 - 2023 then 415 555 2270', '2019 - 2023 then [hidden]'],
  ])('finds a phone number beside other numbers in %j', (text, shown) => {
    expect(hideContactDetails(text)).toMatchObject({ text: shown, hidden: ['phone'] })
  })

  it('hides a long run of digits, since part of it could be a phone number', () => {
    expect(hideContactDetails('Order 1234 5678 9012 3456 7890 1').hidden).toEqual(['phone'])
  })

  it.each([
    ['mail jane @ gmail . com', 'email'],
    ['mail jane@gmail com', 'email'],
    ['mail jane.doe@gmail', 'email'],
    ['call 415 – 555 – 0134', 'phone'],
    ['call +44–20–7946–0958', 'phone'],
    ['call 415_555_0134', 'phone'],
    ['call 415*555*0134', 'phone'],
    ['call 415 -- 555 -- 0134', 'phone'],
    ['call 415 555 O134', 'phone'],
    ['call 4l5 555 0134', 'phone'],
    ['jane@gmail.соm', 'email'],
    ['paypal.mе/jane', 'link'],
    ['пример.рф/pay', 'link'],
    ['see 例子.中国 now', 'link'],
    ['٤١٥٥٥٥٠١٣٤', 'phone'],
    ['४१५५५५०१३४', 'phone'],
    ['4️⃣1️⃣5️⃣5️⃣5️⃣5️⃣0️⃣1️⃣3️⃣4️⃣', 'phone'],
    ['upi jane@ptyes', 'payment'],
    ['upi jane@axisbank', 'payment'],
    ['instagram: jane_doe', 'handle'],
    ['my linkedin is jane-doe-99', 'handle'],
    ['signal: jane.99', 'handle'],
    ['tg @jane_doe', 'handle'],
    ['paypal me jane_doe', 'payment'],
    ['DE89370400440532013000', 'payment'],
    ['HTTPS://Dev.Example.org/x', 'link'],
    ['ＪＡＮＥ＠ＭＡＩＬ．ＣＯＭ', 'email'],
    ['4\u200b1\u200b5 555 0134', 'phone'],
  ])('hides %j before the contract', (text, kind) => {
    const r = hideContactDetails(text)
    expect(r.hidden).toContain(kind)
    expect(r.text).toContain(HIDDEN_TEXT)
    // Nothing of the secret is left showing: no digit, and none of the names used above.
    expect(r.text.replace(/\[hidden\]/g, '')).not.toMatch(/\d|jane|doe|example|gmail|@/i)
  })

  it.each([
    'use console.info(x) for logs',
    'call this.app.listen(3000)',
    'tensor.to(device) then df.to_csv()',
    'thanks @jane, see @types/node',
    'signal the team',
    'paypal is fine',
    'in 2019 - 2023 I worked on it',
    'मैं कल 3 बजे मिलूँगा',
    'résumé.pdf attached',
    'Ça va. Été chaud',
  ])('leaves code and ordinary text alone: %j', (text) => {
    expect(hideContactDetails(text)).toEqual({ text, hidden: [], wholeHidden: false })
  })

  it('hides in the text as it was typed, not the folded copy', () => {
    expect(hideContactDetails('Hi ＪＡＮＥ＠ＭＡＩＬ．ＣＯＭ ok').text).toBe('Hi [hidden] ok')
    expect(hideContactDetails('ok ٤١٥٥٥٥٠١٣٤ ok').text).toBe('ok [hidden] ok')
    expect(hideContactDetails('a 4️⃣1️⃣5️⃣5️⃣5️⃣5️⃣0️⃣1️⃣3️⃣4️⃣ b').text).toBe('a [hidden] b')
  })

  it('treats a contract signed even a moment ahead as not signed', () => {
    const soon = preContract({
      contractSignedAt: new Date(Date.parse(NOW) + 4 * MIN).toISOString(),
    })
    const value = ok(
      postMessage(soon, empty, input({ body: 'mail a@b.example.com' }), ctx(client), settings),
    )
    expect(value.message.body).toBe('mail [hidden]')
    const now = preContract({ contractSignedAt: NOW })
    expect(
      ok(postMessage(now, empty, input({ body: 'mail a@b.example.com' }), ctx(client), settings))
        .message.body,
    ).toBe('mail a@b.example.com')
  })

  it('tells the sender and everyone else, in their own words', () => {
    expect(hiddenNotice(['email'], true)).toBe(
      'We hid your message because it looked like it held an email address. Contact details and payment links stay hidden until the contract is signed.',
    )
    expect(hiddenNoticeForOthers(['email'])).toBe(
      'An email address in this message was hidden. Contact details and payment links stay hidden until the contract is signed.',
    )
    expect(hiddenNoticeForOthers(['email', 'phone'])).toBe(
      'An email address and a phone number in this message were hidden. Contact details and payment links stay hidden until the contract is signed.',
    )
    expect(hiddenNoticeForOthers(['payment'])).toBe(
      'Payment details in this message were hidden. Contact details and payment links stay hidden until the contract is signed.',
    )
    expect(hiddenNoticeForOthers(['email'], true)).toBe(
      'A message was hidden because it looked like it held contact details. Contact details and payment links stay hidden until the contract is signed.',
    )
    expect(hiddenNoticeForOthers([])).toBe('')
    const m = message({ hidden: ['phone'], wholeHidden: false })
    expect(messageNotice(m, CLIENT)).toBe(hiddenNotice(['phone']))
    expect(messageNotice(m, DEV)).toBe(hiddenNoticeForOthers(['phone']))
    expect(messageNotice(message(), DEV)).toBe(null)
    expect(() => messageNotice({ nope: 1 }, DEV)).toThrow('message does not read')
    expect(() => messageNotice(message({ wholeHidden: 'no' }), DEV)).toThrow(RangeError)
  })

  it('opens a file only once the virus scan found it clean', () => {
    const scanner = { role: 'system', id: SCAN_JOB } as WorkroomActor
    const pending = file({ scan: 'pending' }) as WorkroomFile
    expect(problems(canReadFile(pending, signedEngagement(), ctx(client)))).toEqual([
      { field: 'file', message: 'This file is still being checked for viruses.' },
    ])
    const infected = ok(recordScan(pending, 'infected', ctx(scanner)))
    expect(infected.file.scan).toBe('infected')
    expect(infected.event).toEqual({ type: 'workroom.file_scanned', engagementId: 'eng_1' })
    expect(problems(canReadFile(infected.file, signedEngagement(), ctx(client)))).toEqual([
      { field: 'file', message: 'This file failed the virus check and can’t be opened.' },
    ])
    expect(
      canReadFile(
        ok(recordScan(pending, 'clean', ctx(scanner))).file,
        signedEngagement(),
        ctx(client),
      ).ok,
    ).toBe(true)
    // An outsider is still refused for who they are, not for the scan.
    expect(fields(canReadFile(pending, signedEngagement(), ctx(outsider)))).toEqual(['actor'])
  })

  it('records a scan once, by the scan job only, with a known result', () => {
    const scanner = { role: 'system', id: SCAN_JOB } as WorkroomActor
    const pending = file({ scan: 'pending' }) as WorkroomFile
    for (const actor of [scout, staff, developer, client]) {
      expect(problems(recordScan(pending, 'clean', ctx(actor)))).toEqual([
        { field: 'actor', message: 'Only the virus scan job records a scan.' },
      ])
    }
    expect(
      problems(recordScan(file({ scan: 'clean' }) as WorkroomFile, 'clean', ctx(scanner))),
    ).toEqual([{ field: 'file', message: 'This file was scanned already.' }])
    expect(problems(recordScan(pending, 'ok', ctx(scanner)))).toEqual([
      { field: 'result', message: 'The scan result must be "clean" or "infected".' },
    ])
    expect(fields(recordScan({ nope: 1 } as never, 'clean', ctx(scanner)))).toEqual(['file'])
    expect(() => recordScan(pending, 'clean', null as never)).toThrow(RangeError)
  })

  it('reads only the storage path that addFile makes', () => {
    for (const storagePath of [
      'workroom/eng_1/../eng_2/secret',
      'workroom/eng_1/abcd1234/more',
      'workroom/eng_2/abcd1234',
      'workroom/eng_1/short',
      '/workroom/eng_1/abcd1234',
    ]) {
      expect(fields(canReadFile(file({ storagePath }), signedEngagement(), ctx(client)))).toEqual([
        'file',
      ])
    }
    expect(fields(canReadFile(file({ scan: 'unknown' }), signedEngagement(), ctx(client)))).toEqual(
      ['file'],
    )
  })

  it('takes a link with the scheme in capitals, and saves it as the browser reads it', () => {
    const value = ok(
      setLinks(
        signedEngagement(),
        { repoUrl: 'HTTPS://Code.Example.org/Team', trackerUrl: null },
        ctx(developer),
      ),
    )
    expect(value.engagement.repoUrl).toBe('https://code.example.org/Team')
  })

  it('hides the right part of a text with emoji and other characters of two units', () => {
    expect(hideContactDetails('the 👩‍💻 venmo @jane-79').text).toBe('the 👩‍💻 [hidden]')
    expect(hideContactDetails('🎉🎉 mail a@b.example.com 🎉').text).toBe('🎉🎉 mail [hidden] 🎉')
    expect(hideContactDetails('𝟒𝟏𝟓 555 0134 then 𝐣𝐚𝐧𝐞@𝐦𝐚𝐢𝐥.𝐜𝐨𝐦 ok').text).toBe(
      '[hidden] then [hidden] ok',
    )
    expect(hideContactDetails('a👩‍💻b 415 555 0134 👩‍💻').text).toBe('a👩‍💻b [hidden] 👩‍💻')
  })
})

describe('fixes from review, round 2', () => {
  const post = (e: unknown, over: object, thread: object) =>
    postMessage(e, thread as never, input(over) as never, ctx(client), settings)

  it.each([
    'Signal: the build passed',
    'Discord: the server is down',
    'LinkedIn: great post yesterday',
    'Wise: use the platform instead',
    'Telegram: we use it for the team, not here',
    'we are on react@19, need next@15.1.0',
    'pnpm add typescript@5.4.5 and eslint@latest',
    'npm i next@canary',
    'meet@5pm tomorrow',
    'FY27 budget 1500000 for 2027',
    'Merci.Ça marche',
    'Gracias.Mañana empezamos',
    'Это хороший план.Спасибо',
    'the red dot in the corner',
    'items 12, 15, 18, 22, 40',
    'Привет, как дела?',
    'नमस्ते, कैसे हैं आप?',
  ])('leaves ordinary text alone: %j', (text) => {
    expect(hideContactDetails(text)).toEqual({ text, hidden: [], wholeHidden: false })
  })

  it.each([
    ['telegram: jane', 'handle'],
    ['telegram: jane.', 'handle'],
    ['telegram: jane, thanks', 'handle'],
    ['telegram: @jane and more', 'handle'],
    ['signal: jane.99 later', 'handle'],
    ['IG: jane_doe', 'handle'],
    ['snap: jane99', 'handle'],
    ['linkedin profile jane-doe', 'handle'],
    ['415ㅤ555ㅤ0134', 'phone'],
    ['415⠀555⠀0134', 'phone'],
    ['4́1́5́5́5́5́0́1́3́4́', 'phone'],
    ['415̲555̲0134', 'phone'],
    ['415·555·0134', 'phone'],
    ['415•555•0134', 'phone'],
    ['415・555・0134', 'phone'],
    ['415,555,0134', 'phone'],
    ["415'555'0134", 'phone'],
    ['415+555+0134', 'phone'],
    ['415=555=0134', 'phone'],
    ['415#555#0134', 'phone'],
    ['415\\555\\0134', 'phone'],
    ['4l5 555 Ol34', 'phone'],
    ['jane at proton dot me', 'email'],
    ['jane at outlook dot net', 'email'],
    ['jane[at]gmail[.]com', 'email'],
    ['jane <at> example <dot> com', 'email'],
    ['evil[.]com/pay', 'link'],
    ['evil(dot)com', 'link'],
    ['go to evil dot com', 'link'],
    ['DE89 3704 0044 0532 0130 00', 'payment'],
    ['GB29NWBK60161331926819', 'payment'],
  ])('hides all of %j', (text, kind) => {
    const shown = hideContactDetails(text)
    expect(shown.hidden).toContain(kind)
    expect(shown.text).not.toMatch(/jane|415|555|0134|evil|3704|6016/i)
  })

  it('hides all of a character that folds to more than one', () => {
    expect(hideContactDetails('415 555 013⑷ ok').text).toBe('[hidden] ok')
  })

  it('refuses a file that failed the virus check as an attachment, and takes one still being checked', () => {
    const thread = {
      ...empty,
      files: [file({ id: 'f1', scan: 'infected' }), file({ id: 'f2', scan: 'pending' })],
    }
    expect(problems(post(signedEngagement(), { attachmentIds: ['f1'] }, thread))).toEqual([
      {
        field: 'attachmentIds[0]',
        message: 'This file failed the virus check, so it can’t be attached.',
      },
    ])
    expect(
      ok(post(signedEngagement(), { attachmentIds: ['f2'] }, thread)).message.attachmentIds,
    ).toEqual(['f2'])
  })

  it('needs to know whether the person was flagged already', () => {
    for (const flaggedBefore of [undefined, 'no', 0]) {
      expect(problems(post(preContract(), {}, { ...empty, flaggedBefore } as never))).toEqual([
        {
          field: 'flaggedBefore',
          message: 'Whether this person was flagged already could not be read.',
        },
      ])
    }
  })
})

describe('fixes from review, round 3', () => {
  it.each([
    'I’m a dot net developer',
    'I’m good at dot net',
    'the dot com era',
    'Meet me @ cafe. Then we talk',
    'I’m @ home. See you soon',
    'see you @ 5. Bring laptop',
    'Look at a dot in the image',
    'Signal: received, thanks',
    'LinkedIn: done.',
    'fb: done!',
    'Numbers 1,234,567 and 987,654,321 total',
    'Issues #12 #34 #56 #78 #90',
    'install @scope/pkg@1.2.3-beta.1 today',
    'pull docker@sha256:abc first',
  ])('leaves ordinary text alone: %j', (text) => {
    expect(hideContactDetails(text)).toEqual({ text, hidden: [], wholeHidden: false })
  })

  it.each([
    ['jane @ gmail . com', 'mail [hidden]'],
    ['jane @ mail . example . org', 'mail [hidden]'],
    ['jane [at] startup [dot] me', 'mail [hidden]'],
    ['jane @ startup [.] in', 'mail [hidden]'],
    ['jane at proton dot me', 'mail [hidden]'],
    ['jane dot com', 'mail [hidden]'],
    ['evil[.]com/pay', 'mail [hidden]'],
    ['jane@163.com', 'mail [hidden]'],
    ['415#555#0134', 'mail [hidden]'],
    ['415,555,0134', 'mail [hidden]'],
    ['telegram: jane.', 'mail [hidden].'],
  ])('still hides %j', (text, shown) => {
    expect(hideContactDetails(`mail ${text}`).text).toBe(shown)
  })
})

describe('fixes from review, round 4', () => {
  it.each([
    'mail jane @ proton . me',
    'mail jane @ web . de',
    'mail jane @ gmx . de, thanks',
    'mail jane @ mail . in ok',
    'mail jane @ gmx.de',
    'mail jane@2.0-proton.me now',
    'mail jane@1.1-mail.com',
    'call me 4,155,550,134',
    'call +1,415,555,0134',
    'Discord: good#1234',
    'discord: sure#4821',
    'skype: live:jane',
    'mail jane dot doe at gmail dot com',
  ])('hides all of %j', (text) => {
    const shown = hideContactDetails(text)
    expect(shown.hidden.length).toBeGreaterThan(0)
    expect(shown.text).not.toMatch(/jane|doe|proton|gmx|web|4,155|415|good#|sure#|1234|4821/i)
  })

  it.each([
    'Signal: ok, thanks',
    'LinkedIn: done.',
    'install @scope/pkg@1.2.3-beta.1 and pkg@1.0.0-rc.2',
  ])('leaves ordinary text alone: %j', (text) => {
    expect(hideContactDetails(text)).toEqual({ text, hidden: [], wholeHidden: false })
  })
})

describe('fixes from review, round 5', () => {
  it.each([
    'mail jane  @  gmail  .  com',
    'mail jane\t@\tgmail\t.\tcom',
    'mail jane\n@\ngmail\n.\ncom',
    'mail jane\r\n@ gmail .\u00a0com',
    'mail jane at  proton dot me',
    'mail jane  at proton  dot  me',
    'mail jane\nat\nproton\ndot\nme',
    'go to evil  dot  com/pay',
    'Telegram: sure, jane_99',
    'Telegram: sure, @jane_99',
    'telegram: yes jane_99',
    'telegram: done. jane_99',
    'Telegram: ok - jane.doe',
    'Telegram: sure, jane',
    'venmo: sure, @jane-79',
    'skype: fine, live:jane',
    'discord: yes, jane#1234',
    'discord: jane#1234',
    'telegram:\njane_99',
    'mail jane @ proton .me',
    'mail jane @ gmx .de now',
    'mail jane @ proton. me',
    'mail jane @ web. de',
    'mail jane @ web. de and 1,234 more',
    'mail jane @ proton. me today',
    'call 4155 550,134',
    'call $415 555 0134',
    'gpay ₹ 9876543210',
    'call 415 555 10:34',
    'call +44 7911 123,456',
    'mail jane at one dot me',
  ])('hides all of %j', (text) => {
    const shown = hideContactDetails(text)
    expect(shown.hidden.length).toBeGreaterThan(0)
    expect(shown.text).not.toMatch(/jane|proton|gmx|web|evil|4155|415|550|9876|7911|123,456/i)
  })

  it.each([
    'Signal: the build passed',
    'Signal: received, thanks',
    'Meet at 10:30 on 15/03/2027 for $50',
    '2019 - 2023 and $5,000',
    'Line one\n\n\nline two',
  ])('leaves ordinary text alone: %j', (text) => {
    expect(hideContactDetails(text)).toEqual({ text, hidden: [], wholeHidden: false })
  })

  it('hides a short reply after an app’s name whole, as the profile check reads it, rather than risk a handle', () => {
    for (const text of ['Discord: yes, tomorrow', 'Telegram: no.']) {
      expect(hideContactDetails(text)).toMatchObject({ text: HIDDEN_MESSAGE, wholeHidden: true })
    }
  })

  it('keeps white space as written around what it hides', () => {
    expect(hideContactDetails('a  \t mail jane@x.example.com \n\n ok').text).toBe(
      'a  \t mail [hidden] \n\n ok',
    )
  })
})

describe('edges the mutation run found untested', () => {
  const post = (over: object = {}, thread: object = empty, e: unknown = signedEngagement()) =>
    postMessage(e, thread as never, input(over) as never, ctx(client), settings)
  const week = { messages: ['msg_1'], commits: ['abc1234'], pullRequests: ['52'], milestones: [] }
  const draftWith = (
    draft: object,
    sources: object = week,
    weekStart: unknown = '2027-03-08',
    e: unknown = signedEngagement(),
    now = NOW,
  ) =>
    draftStatusNote(
      e,
      weekStart,
      sources as never,
      { text: 'Done.', cites: [{ kind: 'commit', id: 'abc1234' }], ...draft },
      null,
      ctx(scout, now),
    )
  const note = (over: object = {}): StatusNote =>
    ({
      engagementId: 'eng_1',
      weekStart: '2027-03-08',
      text: 'Done.',
      cites: [{ kind: 'commit', id: 'abc1234' }],
      sourceCounts: { messages: 0, commits: 1, pullRequests: 0, milestones: 0 },
      aiDrafted: true,
      draftedAt: NOW,
      editedBy: null,
      editedAt: null,
      sharedBy: null,
      sharedAt: null,
      ...over,
    }) as StatusNote
  const reads = (n: unknown) => viewStatusNote(n, signedEngagement(), ctx(developer)).ok
  const link = (repoUrl: string) =>
    setLinks(signedEngagement(), { repoUrl, trackerUrl: null }, ctx(developer))
  const addWith = (over: object) =>
    addFile(
      signedEngagement(),
      {
        name: 'spec.pdf',
        sizeBytes: 100,
        contentType: 'application/pdf',
        key: 'abcd1234',
        ...over,
      } as never,
      ctx(developer),
      settings,
    )

  it('keeps the limits as decided', () => {
    expect([
      MAX_MESSAGE_LENGTH,
      MAX_NOTE_LENGTH,
      MAX_REASON_LENGTH,
      MAX_FILE_NAME_LENGTH,
      MAX_ATTACHMENTS,
      MAX_CITES,
    ]).toEqual([5000, 4000, 1000, 200, 10, 50])
    expect(HIDDEN_TEXT).toBe('[hidden]')
    expect(HIDDEN_MESSAGE).toBe('[message hidden: it looked like it held contact details]')
    expect([SCOUT, SCAN_JOB]).toEqual(['scout', 'file-scan'])
  })

  it('takes a message, a note, a reason and a file name of exactly the most characters', () => {
    expect(post({ body: 'a'.repeat(5000) }).ok).toBe(true)
    expect(fields(post({ body: 'a'.repeat(5001) }))).toEqual(['body'])
    expect(draftWith({ text: 'a'.repeat(4000) }).ok).toBe(true)
    expect(fields(draftWith({ text: 'a'.repeat(4001) }))).toEqual(['text'])
    const dispute = signedEngagement({ disputeOpen: true })
    expect(workroomAccess(dispute, { ...ctx(staff), staffReason: 'a'.repeat(1000) }).ok).toBe(true)
    expect(
      fields(workroomAccess(dispute, { ...ctx(staff), staffReason: 'a'.repeat(1001) })),
    ).toEqual(['staffReason'])
    expect(addWith({ name: `${'a'.repeat(196)}.pdf` }).ok).toBe(true)
    expect(fields(addWith({ name: `${'a'.repeat(197)}.pdf` }))).toEqual(['name'])
  })

  it('takes exactly 10 attachments and 50 citations', () => {
    const files = Array.from({ length: 11 }, (_, i) => file({ id: `f${i}` }))
    const ids = files.map((f) => f.id)
    expect(post({ attachmentIds: ids.slice(0, 10) }, { ...empty, files }).ok).toBe(true)
    expect(fields(post({ attachmentIds: ids }, { ...empty, files }))).toEqual(['attachmentIds'])
    const commits = Array.from({ length: 51 }, (_, i) => `abc${String(i).padStart(4, '0')}`)
    const cites = commits.map((id) => ({ kind: 'commit', id }))
    const sources = { ...week, commits }
    expect(draftWith({ cites: cites.slice(0, 50) }, sources).ok).toBe(true)
    expect(fields(draftWith({ cites }, sources))).toEqual(['cites'])
    expect(reads(note({ cites: cites.slice(0, 50) }))).toBe(true)
    expect(reads(note({ cites }))).toBe(false)
    expect(reads(note({ cites: [] }))).toBe(false)
  })

  it('takes a list of exactly the most rows', () => {
    const rows = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `ms_${i}`,
        engagementId: 'eng_1',
        title: 'Step',
        status: 'draft',
        position: i + 1,
        dueDate: null,
      }))
    expect(milestoneList('eng_1', rows(100_000)).ok).toBe(true)
    expect(fields(milestoneList('eng_1', rows(100_001)))).toEqual(['milestones'])
    const many = (n: number) => Array.from({ length: n }, () => message())
    expect(() => emailsDue(signedEngagement(), many(100_000), [], NOW, settings)).not.toThrow()
    expect(() => emailsDue(signedEngagement(), many(100_001), [], NOW, settings)).toThrow(
      RangeError,
    )
    const people = (n: number) => Array.from({ length: n }, () => null)
    expect(() => emailsDue(signedEngagement(), [], people(100_000), NOW, settings)).not.toThrow()
    expect(() => emailsDue(signedEngagement(), [], people(100_001), NOW, settings)).toThrow(
      RangeError,
    )
  }, 60_000)

  it('takes the settings at their bounds and refuses one past', () => {
    const GIB = 1024 * 1024 * 1024
    for (const good of [
      { maxFileBytes: 5 * GIB },
      { maxFileBytes: 1 },
      { emailDelayMinutes: 1440 },
      { emailDelayMinutes: 0 },
      { emailGapMinutes: 10080 },
      { emailGapMinutes: 1 },
      { flagAfterHidden: 100 },
      { flagAfterHidden: 1 },
    ]) {
      expect(() => checkSettings({ ...settings, ...good })).not.toThrow()
    }
    for (const bad of [
      { maxFileBytes: 5 * GIB + 1 },
      { emailDelayMinutes: 1441 },
      { emailGapMinutes: 10081 },
      { flagAfterHidden: 101 },
    ]) {
      expect(() => checkSettings({ ...settings, ...bad })).toThrow(RangeError)
    }
  })

  it('allows a message time up to five minutes ahead of the clock, and no more', () => {
    const ahead = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString()
    const failures = (createdAt: string) =>
      emailsDue(signedEngagement(), [message({ createdAt })], [], NOW, settings).failures
    expect(failures(ahead(5 * MIN))).toEqual([])
    expect(failures(ahead(5 * MIN + 1))).toEqual([{ field: 'messages', index: 0 }])
  })

  it('reads only whole dates and timestamps', () => {
    for (const now of [
      ' 2027-03-10T12:00:00.000Z',
      '2027-03-10T12:00:00.000Z ',
      'x2027-03-10T12:00:00.000Z',
      '2027-03-10T12:00:00.000Zx',
      '2027-03-10T24:00:00Z',
      '2027-03-10T12:60:00Z',
      '2027-03-10T12:00:60Z',
      '2027-03-10T12:00:00',
      '2027-03-10T12:00Z',
      '2027-03-10T12:00:00+99:99',
      '2027-13-10T12:00:00Z',
    ]) {
      expect(() => workroomAccess(signedEngagement(), ctx(client, now)), now).toThrow(RangeError)
    }
    for (const now of [
      '2027-03-10T12:00:00Z',
      '2027-03-10T17:30:00.5+05:30',
      '2027-03-10T12:00:00-0800',
    ]) {
      expect(workroomAccess(signedEngagement(), ctx(client, now)).ok, now).toBe(true)
    }
    const due = (dueDate: string) =>
      milestoneList('eng_1', [
        { id: 'ms_1', engagementId: 'eng_1', title: 'A', status: 'draft', position: 1, dueDate },
      ]).ok
    expect(due('2027-03-01')).toBe(true)
    for (const bad of [
      ' 2027-03-01',
      '2027-03-01 ',
      'x2027-03-01',
      '2027-03-01x',
      '2027-13-01',
      '2027-02-30',
    ]) {
      expect(due(bad), bad).toBe(false)
    }
    // 2027 is not a leap year; the day the browser would make of it is a Monday.
    expect(fields(draftWith({}, week, '2027-02-29'))).toEqual(['weekStart'])
  })

  it('refuses a message, a file or a thread that is a list or not a record', () => {
    for (const bad of [[], 'text', 5]) {
      expect(
        fields(postMessage(signedEngagement(), empty, bad as never, ctx(client), settings)),
      ).toEqual(['message'])
    }
    expect(fields(post({}, { ...empty, files: null }))).toEqual(['thread'])
    expect(fields(post({}, { ...empty, messages: null }))).toEqual(['thread'])
    expect(fields(post({}, []))).toEqual(['thread'])
  })

  it('counts a message of only blank-looking characters as empty', () => {
    expect(problems(post({ body: '\u3164\u3164 \u2800' }))).toEqual([
      { field: 'body', message: 'The message is empty.' },
    ])
  })

  it('reads digits from every run of a script’s digits', () => {
    // Double-struck digits sit in the second run of ten mathematical digits.
    expect(hideContactDetails('due 𝟚𝟘𝟚𝟟-𝟘𝟛-𝟘𝟙 𝟙𝟘:𝟛𝟘 ok').hidden).toEqual([])
    expect(hideContactDetails('call 𝟜𝟙𝟝 𝟝𝟝𝟝 𝟘𝟙𝟛𝟜').text).toBe('call [hidden]')
  })

  it.each([
    'okaxis',
    'okhdfcbank',
    'ybl',
    'paytm',
    'ptyes',
    'upi',
    'apl',
    'ibl',
    'axl',
    'axisbank',
    'icici',
    'sbi',
    'hdfcbank',
    'ikwik',
  ])('hides a payment id ending in @%s as a payment', (suffix) => {
    expect(hideContactDetails(`pay jane@${suffix}`)).toEqual({
      text: 'pay [hidden]',
      hidden: ['payment'],
      wholeHidden: false,
    })
  })

  it.each([
    'рф',
    'рус',
    'укр',
    'бел',
    'срб',
    'мкд',
    'қаз',
    'ею',
    'ελ',
    '中国',
    '中國',
    '公司',
    '网络',
    '在线',
    '网址',
    '香港',
    '台湾',
    '台灣',
    '日本',
    'コム',
    '한국',
    'भारत',
    'بھارت',
    'مصر',
    'السعودية',
    'امارات',
    'ایران',
  ])('hides a domain ending in .%s', (ending) => {
    expect(hideContactDetails(`see пример.${ending} now`)).toEqual({
      text: 'see [hidden] now',
      hidden: ['link'],
      wholeHidden: false,
    })
  })

  it.each([
    'asp.net',
    'ado.net',
    'vb.net',
    'ml.net',
    'socket.io',
    'draw.io',
    'system.io',
    'system.net',
    'java.io',
    'java.net',
    'node.js',
    'next.js',
    'vue.js',
  ])('leaves the technology name %s alone', (name) => {
    expect(hideContactDetails(`we use ${name} here`).hidden).toEqual([])
  })

  it('hides a handle at the end of a phrase exactly, keeping the full stop', () => {
    expect(hideContactDetails('signal: jane')).toEqual({
      text: '[hidden]',
      hidden: ['handle'],
      wholeHidden: false,
    })
    expect(hideContactDetails('signal: jane. Thanks').text).toBe('[hidden]. Thanks')
  })

  it('tells addresses and decimals from phone numbers only when the whole run is one', () => {
    for (const text of ['Server 192.168.100.200 is up', 'pi is 3.14159265358 or so']) {
      expect(hideContactDetails(text).hidden, text).toEqual([])
    }
    for (const text of [
      'call +192.168.100.200',
      'call 192.168.100.200.5',
      'call +12345.678901',
      'call 12345.67890.1',
    ]) {
      expect(hideContactDetails(text).hidden, text).toEqual(['phone'])
    }
  })

  it('counts digits for a phone number as decided', () => {
    for (const text of ['ref 123456789012345', 'ref +12345678', 'call 4155550134 1 now']) {
      expect(hideContactDetails(text).hidden, text).toEqual(['phone'])
    }
    for (const text of [
      'ref 1234567890123456',
      'ref 415555013',
      'ref +1234567',
      'ref 12345678',
      'ref +1234567890123456 12345678',
    ]) {
      expect(hideContactDetails(text).hidden, text).toEqual([])
    }
  })

  it('hides all of a character that folds to more than one, at the very end too', () => {
    expect(hideContactDetails('call 415 555 013⑷').text).toBe('call [hidden]')
    expect(hideContactDetails('call 415 555 013⒋').text).toBe('call [hidden]')
    expect(hideContactDetails('call 415 555 013⒋ ok').text).toBe('call [hidden] ok')
  })

  it('hides a bank account number with ten digits or more, and not fewer', () => {
    expect(hideContactDetails('acct de12abcd3456efgh7890').hidden).toEqual(['payment'])
    expect(hideContactDetails('acct de12abcd3456efgh789x').hidden).toEqual([])
  })

  it('hides several finds in order, and finds inside or across others as one', () => {
    expect(hideContactDetails('a@b.example.com then 415 555 0134 then x.example.com/p').text).toBe(
      '[hidden] then [hidden] then [hidden]',
    )
    expect(hideContactDetails('see https://x.example.com/?u=a@b.example.com&z=1 now').text).toBe(
      'see [hidden] now',
    )
    expect(hideContactDetails('telegram: jane_99@x.example.com ok').text).toBe('[hidden] ok')
  })

  it('reads an engagement with both links there, and keeps a cleared link as null', () => {
    expect(readEngagement({ ...signedEngagement(), trackerUrl: undefined })).toBe(null)
    expect(readEngagement({ ...signedEngagement(), repoUrl: undefined })).toBe(null)
    const read = readEngagement(signedEngagement()) as WorkroomEngagement
    expect(read.repoUrl).toBe(null)
    expect(read.trackerUrl).toBe(null)
  })

  it('answers an actor that does not read with a problem, not an error', () => {
    const none = { actor: null as never, now: NOW }
    expect(
      fields(postMessage(signedEngagement(), empty, input() as never, none, settings)),
    ).toEqual(['actor'])
    expect(fields(recordScan(file({ scan: 'pending' }) as WorkroomFile, 'clean', none))).toEqual([
      'actor',
    ])
    expect(
      fields(
        draftStatusNote(
          signedEngagement(),
          '2027-03-08',
          week as never,
          { text: 'x', cites: [] },
          null,
          none,
        ),
      ),
    ).toEqual(['actor'])
    expect(
      fields(
        editStatusNote(
          null as never,
          signedEngagement(),
          week as never,
          { text: 'x', cites: [] },
          ctx({ role: 'developer', userId: 'x' as UserId }),
        ),
      ),
    ).toEqual(['actor'])
  })

  it.each([
    { id: 'a b' },
    { engagementId: 'a b' },
    { authorId: 'jane' },
    { body: 5 },
    { parentId: 'a b' },
    { threadId: null },
    { createdAt: 'yesterday' },
    { attachmentIds: null },
    { attachmentIds: ['ok_id', 'a b'] },
    { hidden: null },
    { hidden: ['email', 'secret'] },
    { wholeHidden: 'no' },
  ])('refuses a stored message with %j', (over) => {
    expect(() => messageNotice(message(over), CLIENT)).toThrow(RangeError)
  })

  it('reads a stored message with something hidden', () => {
    expect(messageNotice(message({ hidden: ['email'] }), CLIENT)).toContain('email address')
  })

  it('joins the thread of the message replied to, and no other', () => {
    const messages = [
      message({ id: 'msg_1', threadId: 'msg_1' }),
      message({ id: 'msg_2', threadId: 'msg_2' }),
      message({ id: 'msg_2', threadId: 'msg_9' }),
    ]
    expect(ok(post({ parentId: 'msg_2' }, { ...empty, messages })).message.threadId).toBe('msg_2')
    expect(ok(post({ parentId: 'msg_1' }, { ...empty, messages })).message.threadId).toBe('msg_1')
    expect(ok(post({})).message.threadId).toBe(null)
    expect(ok(post({})).message.parentId).toBe(null)
  })

  it('keeps a message that hiding makes exactly as long as the limit', () => {
    const at = (prefix: number) =>
      ok(post({ body: `${'x'.repeat(prefix - 1)} a@b.co` }, empty, preContract())).message
    expect(at(4992)).toMatchObject({ wholeHidden: false })
    expect(at(4992).body).toHaveLength(5000)
    expect(at(4993)).toMatchObject({ wholeHidden: true, body: HIDDEN_MESSAGE })
  })

  it('checks a file’s type, name and key exactly', () => {
    for (const contentType of ['x-world/x-vrml', 'a+b/c', 'application/vnd.ms-excel']) {
      expect(addWith({ contentType }).ok, contentType).toBe(true)
    }
    for (const contentType of [' application/pdf', 'application/pdf ', 'application', '/pdf']) {
      expect(problems(addWith({ contentType })), contentType).toEqual([
        {
          field: 'contentType',
          message: 'The file type must be a media type such as application/pdf.',
        },
      ])
    }
    expect(addWith({ name: 'v2..' }).ok).toBe(true)
    expect(addWith({ sizeBytes: 1 }).ok).toBe(true)
    expect(problems(addWith({ name: ' spec.pdf' }))).toEqual([
      { field: 'name', message: 'The file name must not start or end with a space.' },
    ])
    expect(problems(addWith({ name: 5 }))).toEqual([
      { field: 'name', message: 'The file name must be text.' },
    ])
    expect(problems(addWith({ key: 'short' }))).toEqual([
      { field: 'key', message: 'The storage key must be 8 to 64 letters, digits, _ or -.' },
    ])
    expect(() =>
      addFile(signedEngagement(), {} as never, ctx(developer), { ...settings, maxFileBytes: 0 }),
    ).toThrow(RangeError)
  })

  it.each([
    { id: 'a b' },
    { uploadedBy: 'jane' },
    { name: 5 },
    { sizeBytes: 0 },
    { contentType: 5 },
    { storagePath: 5 },
    { addedAt: 'today' },
  ])('refuses a stored file with %j', (over) => {
    expect(problems(canReadFile(file(over), signedEngagement(), ctx(client)))).toEqual([
      { field: 'file', message: 'The file could not be read.' },
    ])
  })

  it('reads a stored file of one byte, and says so exactly when the scan job gets a bad one', () => {
    expect(canReadFile(file({ sizeBytes: 1 }), signedEngagement(), ctx(client)).ok).toBe(true)
    expect(
      problems(
        recordScan(
          file({ id: 'a b' }) as WorkroomFile,
          'clean',
          ctx({ role: 'system', id: SCAN_JOB }),
        ),
      ),
    ).toEqual([{ field: 'file', message: 'The file could not be read.' }])
  })

  it('checks a link’s host, scheme, sign-in and length exactly', () => {
    for (const bad of [
      'https://_a.code.org/x',
      'https://code.org_x/x',
      'https://jane@code.org/x',
      'https://:secret@code.org/x',
    ]) {
      expect(link(bad).ok, bad).toBe(false)
    }
    expect(problems(link('xhttps://code.org/x'))).toEqual([
      { field: 'repoUrl', message: 'The link must start with https://.' },
    ])
    const long = (n: number) => `https://code.org/${'a'.repeat(n - 'https://code.org/'.length)}`
    expect(link(long(2048)).ok).toBe(true)
    expect(problems(link(long(2049)))).toEqual([
      { field: 'repoUrl', message: 'The link must be a link.' },
    ])
    expect(problems(setLinks(signedEngagement(), null as never, ctx(developer)))).toEqual([
      { field: 'links', message: 'The links could not be read.' },
    ])
  })

  it('takes a milestone title of exactly 200 characters and counts each status', () => {
    const row = (over: object) => ({
      id: 'ms_1',
      engagementId: 'eng_1',
      title: 'A',
      status: 'draft',
      position: 1,
      dueDate: null,
      ...over,
    })
    expect(milestoneList('eng_1', [row({ title: 'a'.repeat(200) })]).ok).toBe(true)
    expect(milestoneList('eng_1', [row({ title: 'a'.repeat(201) })]).ok).toBe(false)
    expect(ok(milestoneList('eng_1', [row({}), row({ id: 'ms_2', position: 2 })])).counts).toEqual({
      draft: 2,
    })
  })

  it.each([
    { commits: ['xabc1234'] },
    { commits: ['abc1234x'] },
    { commits: [1234567] },
    { pullRequests: ['52!'] },
    { pullRequests: [52] },
    { messages: ['msg_1', 'a b'] },
    { commits: ['abc1234', 'nothex!'] },
    { pullRequests: ['52', 'a b'] },
    { milestones: ['a b'] },
  ])('refuses the week’s sources with %j', (over) => {
    expect(problems(draftWith({}, { ...week, ...over }))).toEqual([
      {
        field: 'sources',
        message: 'The week’s messages, commits, pull requests and milestones could not be read.',
      },
    ])
  })

  it('checks a citation’s shape exactly', () => {
    const sources = { ...week, pullRequests: ['5', 'p'.repeat(64)] }
    expect(draftWith({ cites: [{ kind: 'pull_request', id: '5' }] }, sources).ok).toBe(true)
    expect(draftWith({ cites: [{ kind: 'pull_request', id: 'p'.repeat(64) }] }, sources).ok).toBe(
      true,
    )
    for (const cite of [
      { kind: 'pull_request', id: 'p'.repeat(65) },
      { kind: 'pull_request', id: '' },
      { kind: 'commit', id: 'abc1234', extra: 1 },
    ]) {
      expect(problems(draftWith({ cites: [cite] }, sources))).toEqual([
        {
          field: 'cites[0]',
          message: 'This must be a message, a commit, a pull request or a milestone.',
        },
      ])
    }
  })

  it('reads a stored note only when every part of it reads', () => {
    expect(reads(note())).toBe(true)
    expect(
      reads(note({ sourceCounts: { messages: 0, commits: 0, pullRequests: 0, milestones: 0 } })),
    ).toBe(true)
    for (const sourceCounts of [
      null,
      { messages: -1, commits: 0, pullRequests: 0, milestones: 0 },
      { messages: 0, commits: -1, pullRequests: 0, milestones: 0 },
      { messages: 0, commits: 0, pullRequests: -1, milestones: 0 },
      { messages: 0, commits: 0, pullRequests: 0, milestones: -1 },
    ]) {
      expect(reads(note({ sourceCounts })), JSON.stringify(sourceCounts)).toBe(false)
    }
    for (const over of [
      { cites: [{ kind: 'commit', id: 'abc1234' }, { kind: 'commit' }] },
      { editedBy: DEV, editedAt: null },
      { editedBy: null, editedAt: NOW },
      { editedBy: 'jane', editedAt: NOW },
      { editedBy: DEV, editedAt: 'today' },
      { sharedBy: DEV, sharedAt: null },
      { sharedBy: null, sharedAt: NOW },
      { sharedBy: 'jane', sharedAt: NOW },
      { sharedBy: DEV, sharedAt: 'today' },
    ]) {
      expect(reads(note(over)), JSON.stringify(over)).toBe(false)
    }
    expect(reads(note({ editedBy: DEV, editedAt: NOW }))).toBe(true)
    expect(
      problems(viewStatusNote(note({ engagementId: 'a b' }), signedEngagement(), ctx(developer))),
    ).toEqual([{ field: 'note', message: 'The note could not be read.' }])
    expect(
      problems(viewStatusNote(note({ engagementId: 'eng_2' }), signedEngagement(), ctx(developer))),
    ).toEqual([{ field: 'note', message: 'This note is not about this engagement.' }])
  })

  it('compares the week with the Monday of the signing week as a whole day', () => {
    const e = signedEngagement({ contractSignedAt: '2027-03-10T09:00:00.000Z' })
    expect(problems(draftWith({}, week, '2027-03-01', e, '2027-03-17T12:00:00.000Z'))).toEqual([
      { field: 'weekStart', message: 'This week is before the contract was signed.' },
    ])
    expect(draftWith({}, week, '2027-03-08', e, '2027-03-17T12:00:00.000Z').ok).toBe(true)
  })

  it('drafts for a week that starts at this very moment', () => {
    expect(
      draftWith({}, week, '2027-03-08', signedEngagement(), '2027-03-08T00:00:00.000Z').ok,
    ).toBe(true)
  })

  it('says exactly what could not be read', () => {
    expect(problems(draftWith({}, week, '2027-03-08', null))).toEqual([
      { field: 'engagement', message: 'The engagement could not be read.' },
    ])
    expect(
      problems(
        draftStatusNote(
          signedEngagement(),
          '2027-03-08',
          week as never,
          null as never,
          null,
          ctx(scout),
        ),
      ),
    ).toEqual([{ field: 'note', message: 'The note could not be read.' }])
    expect(
      problems(
        editStatusNote(
          note(),
          signedEngagement(),
          null as never,
          { text: 'x', cites: [] },
          ctx(developer),
        ),
      ),
    ).toEqual([
      {
        field: 'sources',
        message: 'The week’s messages, commits, pull requests and milestones could not be read.',
      },
    ])
    expect(
      problems(
        editStatusNote(note(), signedEngagement(), week as never, null as never, ctx(developer)),
      ),
    ).toEqual([{ field: 'note', message: 'The change could not be read.' }])
    expect(
      problems(
        editStatusNote(
          null as never,
          signedEngagement(),
          week as never,
          { text: 'x', cites: [] },
          ctx(developer),
        ),
      ),
    ).toEqual([{ field: 'note', message: 'The note could not be read.' }])
    expect(
      problems(
        shareStatusNote(note({ engagementId: 'eng_2' }), signedEngagement(), ctx(developer)),
      ),
    ).toEqual([{ field: 'note', message: 'This note is not about this engagement.' }])
  })

  it('takes an edit of only the words or only the citations, and saves the new citations', () => {
    const edit = (change: object) =>
      editStatusNote(
        note(),
        signedEngagement(),
        week as never,
        { text: 'Done.', cites: [{ kind: 'commit', id: 'abc1234' }], ...change },
        ctx(developer),
      )
    expect(ok(edit({ text: 'Done today.' })).note.text).toBe('Done today.')
    const cites = [{ kind: 'pull_request', id: '52' }]
    expect(ok(edit({ cites })).note.cites).toEqual(cites)
    expect(problems(edit({}))).toEqual([{ field: 'note', message: 'Nothing in the note changed.' }])
  })

  it.each([
    null,
    { userId: 'jane', emailOn: true, lastReadAt: null, lastEmailedAt: null },
    { userId: CLIENT, emailOn: 'yes', lastReadAt: null, lastEmailedAt: null },
    { userId: CLIENT, emailOn: true, lastReadAt: 'today', lastEmailedAt: null },
    { userId: CLIENT, emailOn: true, lastReadAt: null, lastEmailedAt: 'today' },
  ])('lists a recipient that does not read as a failure: %j', (recipient) => {
    expect(emailsDue(signedEngagement(), [], [recipient], NOW, settings).failures).toEqual([
      { field: 'recipients', index: 0 },
    ])
  })

  it('does not count a message from the very moment someone last read', () => {
    const m = message({ authorId: DEV, createdAt: at(60) })
    const due = (lastReadAt: string) =>
      emailsDue(
        signedEngagement(),
        [m],
        [{ userId: CLIENT, emailOn: true, lastReadAt, lastEmailedAt: null }],
        NOW,
        settings,
      ).due
    expect(due(at(60))).toEqual([])
    expect(due(at(61))).toHaveLength(1)
  })
})

describe('fixes from review, round 6', () => {
  it.each([
    'mail jane @ proton. Me',
    'mail jane @ web. De',
    'mail jane @ gmx. De, thanks',
    'add jane_99 on whatsapp',
    'jane_99 on telegram',
    'find me as jane_99 on telegram',
    '@jane_99 (telegram)',
    'telegram/@jane_99',
    'Telegram? jane_99',
    'on Telegram, jane_99',
    'Telegram = jane_99',
    'Telegram → jane_99',
    'Telegram: my handle is jane_99',
    'Telegram - it is jane_99',
    'Telegram: sure thing, jane_99',
    'venmo is @jane',
    'whatsapp me @jane',
    'my ig is @jane',
    'my telegram is @jane',
    'call 415!555!0134',
    'call 415&555&0134',
    'call 415%555%0134',
    'call 415;555;0134',
    'call 415?555?0134',
    'call 415>555>0134',
    'call 415^555^0134',
    'call 415 555 $0134',
    'call 4l5 5S5 0134',
    'call 4I5 5S5 O134',
    'call 415 5B5 0134',
    'mail j a n e @ g m a i l . c o m',
    'mail j.a.n.e @ g m a i l . c o m',
    'visit e v i l . c o m / p a y',
  ])('hides all of %j', (text) => {
    const shown = hideContactDetails(text)
    expect(shown.hidden.length).toBeGreaterThan(0)
    expect(shown.text).not.toMatch(/jane|proton|gmx|web|evil|415|555|0134|j a n e|e v i l/i)
  })

  it.each([
    'I’m @ home. So see you',
    'Meet me @ cafe. In an hour',
    'The ratio is 1:2:3:4:5:6:7:8:9:10',
    'Telegram v2 is out',
  ])('hides %j, a false positive that is accepted', (text) => {
    expect(hideContactDetails(text).hidden.length).toBeGreaterThan(0)
  })

  it.each([
    'Signal: the build passed',
    'Signal: received, thanks',
    'Issues #12 #34 #56 #78 #90',
    'Line items 1, 2, 3 and 4',
    'Version 10.0.19041.1 and IP 192.168.1.1',
    'a b c d e f g h i j k l',
    'Order #1234567 shipped in 2019 - 2023',
  ])('leaves ordinary text alone: %j', (text) => {
    expect(hideContactDetails(text)).toEqual({ text, hidden: [], wholeHidden: false })
  })

  it('keeps the original text where it hides letter-spaced text', () => {
    expect(hideContactDetails('hi j a n e @ g m a i l . c o m ok').text).toBe('hi [hidden] ok')
  })
})

describe('fixes from review, round 7', () => {
  it.each([
    'whats app: jane_99',
    'watsapp jane_99',
    'telegrm: jane_99',
    'tele gram: jane_99',
    'wa jane_99',
    'WA: jane_99',
    'mail j a n e at g m a i l dot com',
  ])('hides all of %j', (text) => {
    const shown = hideContactDetails(text)
    expect(shown.hidden.length).toBeGreaterThan(0)
    expect(shown.text).not.toMatch(/jane|j a n e|g m a i/i)
  })
})

describe('look-alike letters and the last thresholds', () => {
  // Each letter from another alphabet that looks like a Latin one, in a place where it matters.
  const LOOK_ALIKES: Record<string, string> = {
    а: 'a',
    в: 'b',
    е: 'e',
    ё: 'e',
    к: 'k',
    м: 'm',
    н: 'h',
    о: 'o',
    р: 'p',
    с: 'c',
    т: 't',
    у: 'y',
    х: 'x',
    і: 'i',
    ї: 'i',
    ј: 'j',
    ѕ: 's',
    ԁ: 'd',
    ӏ: 'l',
    ԝ: 'w',
    ɡ: 'g',
    ı: 'i',
    α: 'a',
    β: 'b',
    ε: 'e',
    η: 'n',
    ι: 'i',
    κ: 'k',
    ν: 'v',
    ο: 'o',
    ρ: 'p',
    υ: 'u',
    χ: 'x',
    ω: 'w',
  }
  const ENDINGS = [
    'com',
    'net',
    'org',
    'io',
    'dev',
    'co',
    'me',
    'app',
    'ai',
    'in',
    'uk',
    'de',
    'tech',
    'xyz',
    'info',
    'ly',
    'gg',
    'us',
    'ca',
    'au',
    'nz',
    'br',
    'pk',
    'bd',
    'lk',
    'eu',
    'fr',
    'nl',
    'es',
    'se',
    'ch',
    'ie',
    'sg',
    'za',
    'jp',
    'so',
  ]
  it.each(Object.entries(LOOK_ALIKES))('reads %s as %s', (letter, latin) => {
    const text =
      latin === 'w'
        ? `see ${letter}ww.example.org now`
        : (() => {
            const ending = ENDINGS.find((e) => e.includes(latin)) as string
            return `see evil.${ending.replace(latin, letter)} now`
          })()
    expect(hideContactDetails(text), text).toEqual({
      text: 'see [hidden] now',
      hidden: ['link'],
      wholeHidden: false,
    })
  })

  it('counts a run of fifteen digits, and with a plus eight, as a phone number', () => {
    expect(hideContactDetails('ref 123456789012345').hidden).toEqual(['phone'])
    expect(hideContactDetails('ref +12345678').hidden).toEqual(['phone'])
    expect(hideContactDetails('ref +1234567').hidden).toEqual([])
    expect(hideContactDetails('ref 1234567').hidden).toEqual([])
    // A plus counts only at the start of the run.
    expect(hideContactDetails('ref 1234 +5678').hidden).toEqual([])
    expect(hideContactDetails('ref +1234 5678').hidden).toEqual(['phone'])
  })

  it('finds a phone number in a long run by its neighbouring groups', () => {
    expect(hideContactDetails('ids 1234567 4155550134 99').text).toBe('ids [hidden]')
    expect(hideContactDetails('ids 12 123456789 123456 7').text).toBe('ids [hidden]')
  })

  it('covers money and thousands of ten digits or more less than shorter ones', () => {
    expect(hideContactDetails('cost $1,234,567,890').hidden).toEqual(['phone'])
    expect(hideContactDetails('cost 123,456,789').hidden).toEqual([])
    expect(hideContactDetails('cost 1,234,567,890').hidden).toEqual(['phone'])
  })

  it('leaves a decimal and an address alone, and not when something is round them', () => {
    expect(hideContactDetails('x 3.14159265358').hidden).toEqual([])
    expect(hideContactDetails('x 3.14159265358 4155550134').hidden).toEqual(['phone'])
    expect(hideContactDetails('x 192.168.100.200').hidden).toEqual([])
  })

  it('saves one thread for a reply to a message that appears twice', () => {
    const messages = [
      message({ id: 'msg_2', threadId: 'msg_2' }),
      message({ id: 'msg_2', threadId: 'msg_9' }),
    ]
    const value = ok(
      postMessage(
        signedEngagement(),
        { ...empty, messages },
        input({ parentId: 'msg_2' }) as never,
        ctx(client),
        settings,
      ),
    )
    expect(value.message.threadId).toBe('msg_2')
  })
})

describe('fixes after the final review, round 9', () => {
  it.each([
    'add janedoe on whatsapp',
    'find me as janedoe on telegram',
    'message janedoe via telegram',
    'dm janedoe on instagram',
    'my telegram, which I use most days for all of my daily work with clients, is jane_99',
    't e l e g r a m : j a n e _ 9 9',
    't e l e g r a m: jane_99',
    'telegram: j a n e _ 9 9',
    'j a n e _ 9 9 on telegram',
    'Merci.Ça t e l e g r a m : j a n e _ 9 9 . ok',
    'résumé t e l e g r a m: jane_99',
    'mail jane@10.0.0.1',
    'mail jane@192.168.1.1 now',
  ])('hides all of %j', (text) => {
    const shown = hideContactDetails(text)
    expect(shown.hidden.length).toBeGreaterThan(0)
    expect(shown.text).not.toMatch(/jane|j a n e|10\.0|192\.168/i)
  })

  it.each([
    'add me on telegram',
    'message us on whatsapp',
    'reach out on telegram',
    'contact them on whatsapp',
    'call me on whatsapp',
    'Version 10.0.19041.1 and IP 192.168.1.1',
    'next@15.1.0 and typescript@5.4.5',
    'a b c d e f g h',
  ])('leaves %j alone', (text) => {
    expect(hideContactDetails(text)).toEqual({ text, hidden: [], wholeHidden: false })
  })
})

describe('timestamps in pasted logs', () => {
  it.each([
    'at 2027-03-01T09:00:00.000Z it failed',
    'at 2027-03-01 09:00:00+00 it failed',
    'at 2027-03-01 09:00:00 it failed',
    'between 2027-12-31T22:00:00.000Z and 2029-01-01T03:00:00.000Z',
  ])('leaves %j alone', (text) => {
    expect(hideContactDetails(text)).toEqual({ text, hidden: [], wholeHidden: false })
  })

  // A time whose digits, with its offset and fraction, come to ten or more reads as a number,
  // so before the contract these real ones are hidden too: the safe side of the rule.
  it.each([
    ['at 2027-03-01T09:00:00+00:00 it failed', 'at 2027-03-01T[hidden] it failed'],
    ['at 2027-03-01T09:00:00.123456+05:30 it failed', 'at 2027-03-01T[hidden] it failed'],
  ])('hides %j before the contract', (text, shown) => {
    expect(hideContactDetails(text)).toMatchObject({ text: shown, hidden: ['phone'] })
  })

  it('still hides a phone number stuck to a time', () => {
    expect(hideContactDetails('call 10:30+447911123456').hidden).toEqual(['phone'])
    for (const text of [
      'at 09:00:00.4155550134',
      'at 2027-03-01T09:00:00.4155550134Z',
      'at 09:00:00.1234567',
      'at 09:00:00.123456+4155550134',
      'at 2027-03-01T09:00:00+4155550134',
    ]) {
      expect(hideContactDetails(text).hidden, text).toEqual(['phone'])
    }
    expect(hideContactDetails('add janedoe, on whatsapp').hidden).toEqual(['handle'])
  })
})

describe('exact edges from the last mutation run', () => {
  const shown = (text: string) => hideContactDetails(text)

  it('hides a phone number by itself, with the text around it kept', () => {
    expect(shown('ref 123456789012345 end')).toEqual({
      text: 'ref [hidden] end',
      hidden: ['phone'],
      wholeHidden: false,
    })
    expect(shown('ref +12345678 end')).toEqual({
      text: 'ref [hidden] end',
      hidden: ['phone'],
      wholeHidden: false,
    })
    expect(shown('ref 1234567890 end').text).toBe('ref [hidden] end')
    expect(shown('ref 1234567890123456 end').text).toBe('ref 1234567890123456 end')
    expect(shown('ref +1234567 end').text).toBe('ref +1234567 end')
    expect(shown('ref 123456789 end').text).toBe('ref 123456789 end')
    expect(shown('ref 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5 6 end').hidden).toContain('phone')
  })

  it('counts a plus as a country code only at the start of the run', () => {
    expect(shown('ref 12 +3456789').text).toBe('ref 12 +3456789')
    expect(shown('ref +12 34567890').text).toBe('ref [hidden]')
  })

  it('treats trailing spaces in a run as nothing', () => {
    expect(shown('ref 415 555 0134 ').text).toBe('ref [hidden] ')
  })

  it('hides money of ten digits or more and leaves shorter money alone', () => {
    expect(shown('pay $4155550134').text).toBe('pay $[hidden]')
    expect(shown('pay $415555013').text).toBe('pay $415555013')
    expect(shown('pay 4,155,550,134').text).toBe('pay [hidden]')
    expect(shown('pay 415,555,013').text).toBe('pay 415,555,013')
    expect(shown('pay 5,000,000').text).toBe('pay 5,000,000')
  })

  it('reads an address and a decimal as a number only when they are the whole run', () => {
    expect(shown('at 10.20.30.40 now').text).toBe('at 10.20.30.40 now')
    expect(shown('at 10.20.30.40 and 415 555 0134').text).toBe('at 10.20.30.40 and [hidden]')
    expect(shown('pi 3.14159265358 ok').text).toBe('pi 3.14159265358 ok')
    expect(shown('pi 3.14159265358 4155550134 ok').text).toBe('pi [hidden] ok')
  })

  it('joins white space of any kind into one, and keeps a line break when one is there', () => {
    expect(shown('mail jane \n @ gmail . com ok').text).toBe('mail [hidden] ok')
    expect(shown('mail jane \t \n \r @ gmail . com ok').text).toBe('mail [hidden] ok')
    expect(shown('mail jane \n\n@\n\ngmail\n.\ncom ok').text).toBe('mail [hidden] ok')
    expect(shown('telegram:\n\n jane_99').text).toBe('[hidden]')
    expect(shown('a \n\n b').text).toBe('a \n\n b')
    expect(shown('x\n   \n   y').text).toBe('x\n   \n   y')
  })

  it('reads every kind of dash as one in a phone number', () => {
    for (const dash of ['-', '‐', '–', '—', '−', '﹣', '－']) {
      expect(shown(`call 415${dash}555${dash}0134`).text, dash).toBe('call [hidden]')
    }
  })

  it('reads the digit of a script by its place, from the first digit of the run', () => {
    expect(shown('call ٠٤١٥٥٥٥٠١٣٤').text).toBe('call [hidden]')
    expect(shown('due ٢٠٢٧-٠٣-٠١').hidden).toEqual([])
    expect(shown('call ０４１５５５５０１３４').text).toBe('call [hidden]')
  })

  it('hides letter-spaced payment handles and urls', () => {
    expect(shown('p a y p a l : @ j a n e').text).toBe('[hidden]')
    expect(shown('v e n m o   @ j a n e 9')).toEqual({
      text: '[hidden]',
      hidden: ['email'],
      wholeHidden: false,
    })
    expect(shown('h t t p s : / / e v i l . c o m').text).toBe('[hidden]')
    expect(shown('see w w w . e v i l . c o m now').text).toBe('see [hidden] now')
    expect(shown('c a s h a p p : $ j a n e')).toEqual({
      text: '[hidden]',
      hidden: ['payment'],
      wholeHidden: false,
    })
  })

  it('keeps the order of finds that start in the same place, longest first', () => {
    expect(shown('https://x.example.com/a@b.example.com').text).toBe('[hidden]')
    expect(shown('a@b.example.com/x').text).toBe('[hidden]/x')
  })

  it('takes a stored link that is the same as the saved one only as unchanged', () => {
    const e = signedEngagement({ repoUrl: 'https://code.example.org/x' })
    expect(readEngagement(e)?.repoUrl).toBe('https://code.example.org/x')
    expect(readEngagement({ ...e, repoUrl: 'http://code.example.org/x' })?.repoUrl).toBe(null)
    expect(readEngagement({ ...e, trackerUrl: 'http://code.example.org/x' })?.trackerUrl).toBe(null)
    expect(readEngagement({ ...e, repoUrl: 5 })?.repoUrl).toBe(null)
  })

  it('does not email someone with no unread message', () => {
    const due = emailsDue(
      signedEngagement(),
      [message({ authorId: CLIENT, createdAt: at(60) })],
      [{ userId: CLIENT, emailOn: true, lastReadAt: null, lastEmailedAt: null }],
      NOW,
      settings,
    )
    expect(due.due).toEqual([])
  })
})

describe('status note audit, file names and spoken contact details', () => {
  const add = (e: unknown, over: object = {}) =>
    addFile(
      e,
      {
        name: 'spec.pdf',
        sizeBytes: 100,
        contentType: 'application/pdf',
        key: 'abcd1234',
        ...over,
      } as never,
      ctx(developer),
      settings,
    )
  const drafted = (): StatusNote =>
    ok(
      draftStatusNote(
        signedEngagement(),
        '2027-03-08',
        { messages: ['msg_1'], commits: ['abc1234'], pullRequests: [], milestones: [] },
        { text: 'Finished the sync.', cites: [{ kind: 'commit', id: 'abc1234' }] },
        null,
        ctx(scout),
      ),
    ).note

  it('returns the audit record and the event when staff read a status note', () => {
    const shared = ok(shareStatusNote(drafted(), signedEngagement(), ctx(developer))).note
    const read = ok(
      viewStatusNote(shared, signedEngagement({ disputeOpen: true }), {
        ...ctx(staff),
        staffReason: 'Dispute.',
      }),
    )
    expect(read.audit).toEqual({ userId: STAFF, reason: 'Dispute.', at: NOW })
    expect(read.event).toEqual({ type: 'workroom.staff_viewed', engagementId: 'eng_1' })
    expect(read.note).toMatchObject({ shared: true, aiDrafted: true })
    // The people on the engagement leave no staff audit.
    const mine = ok(viewStatusNote(shared, signedEngagement(), ctx(client)))
    expect(mine.audit).toBeNull()
    expect(mine.event).toBeNull()
  })

  it('refuses a file name with a line break or a tab of any kind', () => {
    for (const name of ['a\rb.pdf', 'a\tb.pdf', 'a\nb.pdf', 'a\r\nb.pdf']) {
      expect(fields(add(signedEngagement(), { name }))).toEqual(['name'])
    }
    ok(add(signedEngagement(), { name: 'a b.pdf' }))
  })

  it('reads only real times as times, so a number shaped like one is hidden', () => {
    for (const number of [
      'Call 41:55:55.1234',
      'Call 14:15:55+1234',
      'Ring 24:00:00.12345',
      'Call 14:15:55.1234',
      // Ten digits with an offset, a fraction, or across a range are a number all the same.
      'Call 21:25:55-1200',
      'Call 21:25:55+12:00',
      'Call 21:25:55.12+10',
      'Call 21:25:55 - 12:34',
      'Call 21:25:55-12:34',
      'Call 20:10:12.345678',
      'Call 2027-03-01 21:25:55-1200',
      // Hours, minutes and seconds out of range are not a time, so the range breaks.
      'Call +21:25 - 61:23',
      // Nor is an offset beyond fourteen hours.
      'Call +21:25+1530',
      'Call 21:25:55 - 61:23',
      'Call 21:25:55-21:73',
      'Call 21:25:55-12:34:99',
    ]) {
      expect(hideContactDetails(number)).toMatchObject({ hidden: ['phone'] })
    }
    // A date in front does not let one through.
    for (const number of ['Call 2027-03-01 14:15:55+1234', 'Call 2027-03-01T14:15:55.1234']) {
      expect(hideContactDetails(number).hidden).toEqual(['phone'])
      expect(hideContactDetails(number).text).not.toContain('1234')
    }
    for (const time of [
      'meet at 10:30',
      'call 23:59',
      'at 09:15:00 tomorrow',
      'meeting 9:30-10:15 then',
      'logged 2027-03-01 09:00:00',
      'meet 09:00-17:30',
      'call 09:15+05:30 then',
      '08:00 to 17:00',
      'error at 2027-03-01T09:00:00.123Z',
    ]) {
      expect(hideContactDetails(time)).toEqual({ text: time, hidden: [], wholeHidden: false })
    }
  })

  it('hides the whole address when only the "@" is spelled out', () => {
    for (const [text, shown] of [
      ['jane at gmail.com', '[hidden]'],
      ['Jane.Doe at proton.me', '[hidden]'],
      ['write jane at gmail.com please', 'write [hidden] please'],
      ['jane at gmail.com.', '[hidden].'],
      ['jane99 at example.com', '[hidden]'],
      ['jane at outlook.co.uk', '[hidden]'],
      ['jane at yahoo.co.in', '[hidden]'],
      ['j_doe at company.org', '[hidden]'],
      ['jane at mail.com', '[hidden]'],
      ['jane at gmail.com.au', '[hidden]'],
    ] as const) {
      const r = hideContactDetails(text)
      // The domain is also a link, so both kinds are named.
      expect(r.text).toBe(shown)
      expect(r.hidden).toContain('email')
    }
  })

  it('keeps a sentence that says where, hiding only the link', () => {
    for (const [text, shown] of [
      ['look at github.com/foo', 'look at [hidden]'],
      ['look at github.com', 'look at [hidden]'],
      ['find it at example.org', 'find it at [hidden]'],
      ['see you at cafe.de', 'see you at [hidden]'],
      ['We met at google.com', 'We met at [hidden]'],
      ['Check it out at foo.com', 'Check it out at [hidden]'],
      ["I'm at acme.io", "I'm at [hidden]"],
      ['stuck at step.in', 'stuck at [hidden]'],
      ['interview at google.com today', 'interview at [hidden] today'],
      // A path after the domain makes it a link, even after a name.
      ['jane.doe at example.com/docs', 'jane.doe at [hidden]'],
      // Not a name to write to: a number, a time, dots after a word, a mail service as a host.
      ['e.g. at example.com', 'e.g. at [hidden]'],
      ['wait... at foo.com', 'wait... at [hidden]'],
      ['meet 10am at google.com', 'meet 10am at [hidden]'],
      ['room 3 at acme.io', 'room 3 at [hidden]'],
      ['sign in at mail.google.com', 'sign in at [hidden]'],
      ['version 1.2 at example.com', 'version 1.2 at [hidden]'],
    ] as const) {
      expect(hideContactDetails(text)).toMatchObject({ text: shown, hidden: ['link'] })
    }
  })
})
