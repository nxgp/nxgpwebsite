import { describe, expect, it } from 'vitest'
import type { OrganizationId } from '../../server/ids'
import * as rules from './rules'
import {
  DATA_CLASSES,
  LISTING_KINDS,
  MAX_MANIFEST_BYTES,
  PUBLISHER_ROLES,
  acceptPublisherTerms,
  checkListingForSubmit,
  checkPublishAccess,
  checkVersionUpload,
  createListing,
  compareVersions,
  manifestChanges,
  parseManifest,
  submitVersion,
  updateListing,
  versionHistory,
  validateListingDraft,
  validateManifest,
  type Manifest,
  type PublishContext,
  type PublisherActor,
  type PublisherOrg,
  type RuleResult,
  type StoredListing,
  type StoredVersion,
  type VersionStatus,
} from './rules'

// Made-up names, numbers and addresses: no real listing or price is written in this repository.
const USER = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8X' as const
const OTHER_USER = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8Y' as const
const ORG = 'org_01JF6Y8X2K9Q4M7V3T5R1N0P9A' as const
const OTHER_ORG = 'org_01JF6Y8X2K9Q4M7V3T5R1N0P9B' as const
const NOW = '2027-03-01T09:00:00.000Z'
const TERMS = 'v3'

const good = (): Record<string, unknown> => ({
  slug: 'acme-notes',
  type: 'agent',
  version: '2.1.0',
  publisher: 'acme-labs',
  interfaces: {
    a2a: { agentCard: 'https://agents.acme-labs.dev/notes/agent-card.json' },
    mcp: { serverJson: 'https://agents.acme-labs.dev/notes/server.json' },
  },
  permissions: {
    tools: ['notes.read', 'notes.write'],
    dataClasses: ['PII'],
    egress: ['api.acme-labs.dev'],
  },
  compliance: {
    hipaaBaa: false,
    soc2: 'type1',
    residency: ['us', 'de'],
  },
  pricing: [
    { plan: 'basic', model: 'subscription', amount: 1500, includes: { notes: 50 } },
    { plan: 'pay-as-you-go', model: 'usage', meter: 'notes_made', unitAmount: 7 },
  ],
  evals: { suite: 'evals/notes.yaml', minPassRate: 0.85 },
  steward: { eligible: true, plans: ['care'] },
})

/** A copy of the good manifest with the value at `path` set, or removed when undefined. */
function set(path: string, value: unknown, base: Record<string, unknown> = good()) {
  const keys = path.split('.')
  let node: Record<string, unknown> = base
  for (const key of keys.slice(0, -1)) node = node[key] as Record<string, unknown>
  const last = keys[keys.length - 1] ?? ''
  if (value === undefined) delete node[last]
  else node[last] = value
  return base
}

const problemsOf = <T>(result: RuleResult<T>) => (result.ok ? [] : result.problems)
const fieldsOf = <T>(result: RuleResult<T>) => problemsOf(result).map((p) => p.field)
const refused = (field: string, message: string) => ({ ok: false, problems: [{ field, message }] })

function accepted<T>(result: RuleResult<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.problems))
  return result.value
}

describe('names', () => {
  it('has the four kinds a publisher can list, and the roles that may publish', () => {
    expect(LISTING_KINDS).toEqual(['agent', 'mcp_server', 'component', 'blueprint'])
    expect(PUBLISHER_ROLES).toEqual(['owner', 'member'])
  })

  it('can not certify, approve or reject anything', () => {
    expect(
      Object.keys(rules).filter((name) => /certif|approv|reject|decide|fail|ban/i.test(name)),
    ).toEqual([])
  })
})

describe('validateManifest', () => {
  it('accepts a valid manifest and returns what it read, not the object that came in', () => {
    const input = good()
    const result = accepted(validateManifest(input))

    expect(result).toEqual(good())
    expect(result).not.toBe(input)
    expect(result.permissions).not.toBe(input.permissions)
    expect(result.pricing[0]).not.toBe((input.pricing as unknown[])[0])
  })

  it('does not change what it was given', () => {
    const input = structuredClone(good())
    const frozen = JSON.parse(JSON.stringify(input), (_k, v: unknown) =>
      typeof v === 'object' && v !== null ? Object.freeze(v) : v,
    ) as unknown

    expect(validateManifest(frozen).ok).toBe(true)
    expect(validateManifest(input).ok).toBe(true)
    expect(input).toEqual(good())
  })

  it('accepts an object with no prototype, and a manifest without the optional parts', () => {
    const bare = Object.assign(Object.create(null) as object, good())
    set('compliance', undefined, bare as Record<string, unknown>)
    set('steward', undefined, bare as Record<string, unknown>)

    expect(validateManifest(bare).ok).toBe(true)
  })

  it.each([null, undefined, [], 'x', 5, true, new Date(), new Map(), new (class A {})()])(
    'refuses a manifest that is not a plain object: %s',
    (input) => {
      expect(validateManifest(input)).toEqual(
        refused('manifest', 'The manifest must be an object.'),
      )
    },
  )

  it.each([
    'slug',
    'type',
    'version',
    'publisher',
    'interfaces',
    'permissions',
    'pricing',
    'evals',
  ])('names %s when it is missing', (key) => {
    expect(validateManifest(set(key, undefined))).toEqual(refused(key, `${key} is required.`))
  })

  it.each([null, '', 0, false])('does not read %j as a missing value', (value) => {
    for (const key of ['slug', 'permissions', 'pricing', 'evals', 'interfaces']) {
      expect(fieldsOf(validateManifest(set(key, value)))).toEqual([key])
    }
  })

  it('names a field the schema does not know, wherever it is', () => {
    expect(validateManifest(set('extra', 1))).toEqual({
      ok: false,
      problems: [
        {
          field: 'extra',
          message: expect.stringMatching(
            /^extra is not a field of this schema\. Known fields: slug,/,
          ),
        },
      ],
    })
    for (const path of [
      'permissions.shell',
      'interfaces.grpc',
      'evals.timeout',
      'compliance.gdpr',
    ]) {
      expect(fieldsOf(validateManifest(set(path, 'x')))).toEqual([path])
    }
    expect(
      fieldsOf(validateManifest(set('pricing', [{ ...(good().pricing as object[])[0], tax: 1 }]))),
    ).toEqual(['pricing[0].tax'])
  })

  it('names a key called __proto__ and leaves every object alone', () => {
    const text = JSON.stringify(good()).replace('{', '{"__proto__":{"polluted":true},')
    const result = validateManifest(JSON.parse(text))

    expect(fieldsOf(result)).toEqual(['__proto__'])
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(Object.getPrototypeOf(accepted(validateManifest(good())))).toBe(Object.prototype)
  })

  it('shows an odd key in a message in a safe form', () => {
    const key = `x\u0000${'y'.repeat(100)}`
    const result = validateManifest(set(key, 1))

    expect(problemsOf(result)[0]?.field).not.toContain('\u0000')
    expect(problemsOf(result)[0]?.field.length).toBeLessThan(80)
  })

  describe('slug, type, version and publisher', () => {
    it.each([
      'a',
      'ab',
      'Acme-Notes',
      'acme_notes',
      '-acme',
      'acme-',
      'acme--notes',
      'ac me',
      'acme.notes',
      'é-notes',
      'x'.repeat(65),
      5,
      ['a'],
    ])('refuses the slug %j', (slug) => {
      expect(fieldsOf(validateManifest(set('slug', slug)))).toEqual(['slug'])
    })

    it.each(['abc', 'a-b-c', 'x'.repeat(64), 'a1-2b'])('accepts the slug %s', (slug) => {
      expect(validateManifest(set('slug', slug)).ok).toBe(true)
    })

    it('reads the publisher the same way', () => {
      expect(fieldsOf(validateManifest(set('publisher', 'Acme Labs')))).toEqual(['publisher'])
      expect(validateManifest(set('publisher', 'acme-labs-x')).ok).toBe(true)
    })

    it.each(['agent', 'mcp_server', 'component', 'blueprint'])('accepts the type %s', (type) => {
      const base = set('type', type)
      set('interfaces', { mcp: { serverJson: 'https://a.acme-labs.dev/s.json' } }, base)
      expect(validateManifest(base).ok).toBe(true)
    })

    it.each(['Agent', 'package', 'talent_service', 'steward_plan', '', null, 1])(
      'refuses the type %j and lists the kinds',
      (type) => {
        const result = validateManifest(set('type', type))
        expect(problemsOf(result)).toEqual([
          {
            field: 'type',
            message: 'type must be one of: agent, mcp_server, component, blueprint.',
          },
        ])
      },
    )

    it.each(['0.0.1', '1.4.0', '10.20.30', '999999999.0.0', '0.0.0'])(
      'accepts the version %s',
      (version) => {
        expect(validateManifest(set('version', version)).ok).toBe(true)
      },
    )

    it.each([
      '1.4',
      '1.4.0.1',
      'v1.4.0',
      '1.4.0-beta',
      '1.4.0+build',
      '01.4.0',
      '1.04.0',
      '1.4.00',
      ' 1.4.0',
      '1.4.0\n',
      '1000000000.0.0',
      '-1.0.0',
      '1.x.0',
      140,
      null,
    ])('refuses the version %j', (version) => {
      expect(fieldsOf(validateManifest(set('version', version)))).toEqual(['version'])
    })
  })

  describe('interfaces', () => {
    const withInterfaces = (interfaces: unknown, type = 'agent') =>
      validateManifest(set('interfaces', interfaces, set('type', type)))

    it('needs at least one interface', () => {
      expect(withInterfaces({})).toEqual(
        refused('interfaces', 'interfaces must declare at least one of a2a, mcp or openapi.'),
      )
    })

    it('accepts any one of them, and all three', () => {
      const url = 'https://api.acme-labs.dev/x'
      expect(withInterfaces({ a2a: { agentCard: url } }).ok).toBe(true)
      expect(withInterfaces({ openapi: { spec: url } }).ok).toBe(true)
      expect(
        withInterfaces({
          a2a: { agentCard: url },
          mcp: { serverJson: url },
          openapi: { spec: url },
        }).ok,
      ).toBe(true)
    })

    it('needs the mcp interface for an MCP server', () => {
      const url = 'https://api.acme-labs.dev/x'
      expect(withInterfaces({ a2a: { agentCard: url } }, 'mcp_server')).toEqual(
        refused('interfaces.mcp', 'interfaces.mcp is required for an MCP server.'),
      )
      expect(withInterfaces({ mcp: { serverJson: url } }, 'mcp_server').ok).toBe(true)
    })

    it('names the inner field that is missing or unknown', () => {
      expect(fieldsOf(withInterfaces({ a2a: {} }))).toEqual(['interfaces.a2a.agentCard'])
      expect(fieldsOf(withInterfaces({ a2a: { card: 'https://a.acme-labs.dev/x' } }))).toEqual([
        'interfaces.a2a.card',
        'interfaces.a2a.agentCard',
      ])
      expect(fieldsOf(withInterfaces({ mcp: 'https://a.acme-labs.dev/x' }))).toEqual([
        'interfaces.mcp',
      ])
    })

    it.each([
      'http://api.acme-labs.dev/x',
      'ftp://api.acme-labs.dev/x',
      'javascript:alert(1)',
      'data:text/html,hi',
      'file:///etc/passwd',
      '//api.acme-labs.dev/x',
      'api.acme-labs.dev/x',
      'https://user:pass@api.acme-labs.dev/x',
      'https://user@api.acme-labs.dev/x',
      'https://127.0.0.1/x',
      'https://10.0.0.5/x',
      'https://[::1]/x',
      'https://0x7f.1/x',
      'https://2130706433/x',
      'https://localhost/x',
      'https://app.localhost/x',
      'https://box.local/x',
      'https://db.internal/x',
      'https://nas.lan/x',
      'https://acme/x',
      'https://acme-labs.dev./x',
      'https://münchen.de/x',
      'https://аcme-labs.dev/x',
      'https://acme-labs.dev%2eevil.com/x',
      'https://acme-labs.dev\u3002evil.com/x',
      'https:api.acme-labs.dev/x',
      'https:/api.acme-labs.dev/x',
      'HTTPS://api.acme-labs.dev/x',
      'https://api.acme-labs.dev:443/x',
      'https://api.acme-labs.dev:/x',
      'https://box.test/x',
      'https://box.example/x',
      'https://box.invalid/x',
      'https://abc.onion/x',
      'https://wiki.corp/x',
      'https://1.0.0.10.in-addr.arpa/x',
      'https://\u212acme-labs.dev/x',
      'https://acme-labs.d\u0435v/x',
      'https://-acme.dev/x',
      'https://acme_labs.dev/x',
      'https:///x',
      'https://api.acme-labs.dev/a b',
      'https://api.acme-labs.dev/a\nb',
      'https://api.acme-labs.dev/a\tb',
      'https://api.acme-labs.dev\\@evil.dev/x',
      ' https://api.acme-labs.dev/x',
      '',
      `https://api.acme-labs.dev/${'a'.repeat(2100)}`,
      5,
      null,
    ])('refuses the address %j', (address) => {
      const result = withInterfaces({ a2a: { agentCard: address } })
      expect(fieldsOf(result)).toEqual(['interfaces.a2a.agentCard'])
    })

    it.each([
      'https://api.acme-labs.dev/x?y=1#z',
      'https://API.Acme-Labs.dev/x',
      'https://api.acme-labs.dev:8443/x',
      'https://xn--mnchen-3ya.de/x',
      'https://a.b.c.d.acme-labs.dev',
    ])('accepts the address %s', (address) => {
      expect(withInterfaces({ a2a: { agentCard: address } }).ok).toBe(true)
    })

    it('says what is wrong with the address', () => {
      expect(
        problemsOf(withInterfaces({ a2a: { agentCard: 'http://api.acme-labs.dev/x' } }))[0]
          ?.message,
      ).toBe(
        'interfaces.a2a.agentCard must be an https address with a public host name and no user name or password.',
      )
      expect(
        problemsOf(withInterfaces({ a2a: { agentCard: 'https://10.0.0.5/x' } }))[0]?.message,
      ).toBe(
        'interfaces.a2a.agentCard must be an https address with a public host name, not an IP address, localhost or an internal name.',
      )
    })
  })

  describe('permissions', () => {
    it('needs all three lists, which can be empty: not declared is not the same as none', () => {
      for (const key of ['tools', 'dataClasses', 'egress']) {
        expect(validateManifest(set(`permissions.${key}`, undefined))).toEqual(
          refused(`permissions.${key}`, `permissions.${key} is required.`),
        )
        expect(fieldsOf(validateManifest(set(`permissions.${key}`, null)))).toEqual([
          `permissions.${key}`,
        ])
      }
      const none = set('permissions', { tools: [], dataClasses: [], egress: [] })
      expect(validateManifest(none).ok).toBe(true)
    })

    it.each(['read', 'files.read', 'a1.b_2-c', 'x.y.z'])('accepts the tool %s', (tool) => {
      expect(validateManifest(set('permissions.tools', [tool])).ok).toBe(true)
    })

    it.each([
      '',
      'Files.read',
      'files.',
      '.read',
      'files..read',
      'files read',
      '1files',
      'files/read',
      'a'.repeat(81),
      5,
      null,
      'files.read\n',
    ])('refuses the tool %j, and names its place in the list', (tool) => {
      expect(fieldsOf(validateManifest(set('permissions.tools', ['notes.read', tool])))).toEqual([
        'permissions.tools[1]',
      ])
    })

    it('refuses a tool listed twice, and a list that is too long', () => {
      expect(validateManifest(set('permissions.tools', ['a.b', 'c.d', 'a.b']))).toEqual(
        refused('permissions.tools[2]', 'permissions.tools[2] repeats "a.b". List each once.'),
      )
      const many = Array.from({ length: 101 }, (_, i) => `tool.n${i}`)
      expect(fieldsOf(validateManifest(set('permissions.tools', many)))).toEqual([
        'permissions.tools',
      ])
    })

    it.each([...DATA_CLASSES])('accepts the data class %s', (dataClass) => {
      expect(validateManifest(set('permissions.dataClasses', [dataClass])).ok).toBe(true)
    })

    it.each(['pii', 'PII ', 'health', '', null, 1])(
      'refuses the data class %j and lists the classes',
      (dataClass) => {
        const result = validateManifest(set('permissions.dataClasses', ['PII', dataClass]))
        expect(problemsOf(result)).toEqual([
          {
            field: 'permissions.dataClasses[1]',
            message: `permissions.dataClasses[1] must be one of: ${DATA_CLASSES.join(', ')}.`,
          },
        ])
      },
    )

    it('refuses a data class listed twice', () => {
      expect(fieldsOf(validateManifest(set('permissions.dataClasses', ['PHI', 'PHI'])))).toEqual([
        'permissions.dataClasses[1]',
      ])
    })

    it.each([
      'https://api.acme-labs.dev',
      'api.acme-labs.dev/path',
      'api.acme-labs.dev:443',
      '*.acme-labs.dev',
      'API.acme-labs.dev',
      'localhost',
      '127.0.0.1',
      'db.internal',
      'acme',
      '',
      'api.acme-labs.dev ',
      5,
      null,
    ])('refuses the egress host %j', (host) => {
      expect(
        fieldsOf(validateManifest(set('permissions.egress', ['api.acme-labs.dev', host]))),
      ).toEqual(['permissions.egress[1]'])
    })

    it('accepts public hosts, and not one twice', () => {
      expect(
        validateManifest(set('permissions.egress', ['a.acme-labs.dev', 'b.acme-labs.dev'])).ok,
      ).toBe(true)
      expect(
        fieldsOf(
          validateManifest(set('permissions.egress', ['a.acme-labs.dev', 'a.acme-labs.dev'])),
        ),
      ).toEqual(['permissions.egress[1]'])
    })

    it('reads a list with a hole as having a missing value', () => {
      // eslint-disable-next-line no-sparse-arrays
      const holey = ['a.b', , 'c.d']
      expect(fieldsOf(validateManifest(set('permissions.tools', holey)))).toEqual([
        'permissions.tools[1]',
      ])
    })

    it('refuses a value that is not a list, and one that is not an object', () => {
      expect(fieldsOf(validateManifest(set('permissions.tools', 'a.b')))).toEqual([
        'permissions.tools',
      ])
      expect(fieldsOf(validateManifest(set('permissions.tools', { 0: 'a.b' })))).toEqual([
        'permissions.tools',
      ])
      expect(validateManifest(set('permissions', ['a']))).toEqual(
        refused('permissions', 'permissions must be an object.'),
      )
    })
  })

  describe('compliance', () => {
    it('is optional, and each claim is checked when it is made', () => {
      expect(validateManifest(set('compliance', {})).ok).toBe(true)
      expect(validateManifest(set('compliance', { hipaaBaa: true })).ok).toBe(true)
      expect(fieldsOf(validateManifest(set('compliance.hipaaBaa', 'yes')))).toEqual([
        'compliance.hipaaBaa',
      ])
      expect(fieldsOf(validateManifest(set('compliance.hipaaBaa', 1)))).toEqual([
        'compliance.hipaaBaa',
      ])
    })

    it.each(['none', 'type1', 'type2'])('accepts soc2 %s', (level) => {
      expect(validateManifest(set('compliance.soc2', level)).ok).toBe(true)
    })

    it.each(['type3', 'Type2', true, null, ''])('refuses soc2 %j', (level) => {
      expect(fieldsOf(validateManifest(set('compliance.soc2', level)))).toEqual(['compliance.soc2'])
    })

    it.each(['USA', 'U', 'us ', 'U1', 'ü', '', 5, null])('refuses the region %j', (region) => {
      expect(fieldsOf(validateManifest(set('compliance.residency', ['us', region])))).toEqual([
        'compliance.residency[1]',
      ])
    })

    it('needs at least one region when the list is there, and not one twice', () => {
      expect(fieldsOf(validateManifest(set('compliance.residency', [])))).toEqual([
        'compliance.residency',
      ])
      expect(fieldsOf(validateManifest(set('compliance.residency', ['us', 'us'])))).toEqual([
        'compliance.residency[1]',
      ])
    })

    it('refuses a compliance value that is null', () => {
      expect(fieldsOf(validateManifest(set('compliance', null)))).toEqual(['compliance'])
    })
  })

  describe('pricing', () => {
    const plans = (...items: unknown[]) => validateManifest(set('pricing', items))
    const sub = { plan: 'basic', model: 'subscription', amount: 100 }
    const use = { plan: 'metered', model: 'usage', meter: 'calls', unitAmount: 2 }

    it('needs at least one plan, and not more than twenty', () => {
      expect(plans()).toEqual(refused('pricing', 'pricing must have 1 to 20 items.'))
      expect(plans(...Array.from({ length: 21 }, (_, i) => ({ ...sub, plan: `p${i}` })))).toEqual(
        refused('pricing', 'pricing must have 1 to 20 items.'),
      )
      expect(plans(...Array.from({ length: 20 }, (_, i) => ({ ...sub, plan: `p${i}` }))).ok).toBe(
        true,
      )
    })

    it.each(['subscription', 'license'])(
      'prices a %s with an amount, and nothing per unit',
      (model) => {
        expect(plans({ plan: 'a', model, amount: 0 }).ok).toBe(true)
        expect(plans({ plan: 'a', model })).toEqual(
          refused('pricing[0].amount', 'pricing[0].amount is required.'),
        )
        expect(fieldsOf(plans({ plan: 'a', model, amount: 5, unitAmount: 2 }))).toEqual([
          'pricing[0].unitAmount',
        ])
        expect(fieldsOf(plans({ plan: 'a', model, amount: 5, meter: 'calls' }))).toEqual([
          'pricing[0].meter',
        ])
      },
    )

    it.each(['usage', 'outcome'])('prices a %s by the unit, with a meter', (model) => {
      expect(plans({ plan: 'a', model, meter: 'calls', unitAmount: 3 }).ok).toBe(true)
      expect(fieldsOf(plans({ plan: 'a', model }))).toEqual([
        'pricing[0].meter',
        'pricing[0].unitAmount',
      ])
      expect(plans({ plan: 'a', model, meter: 'calls', unitAmount: 3, amount: 9 })).toEqual(
        refused(
          'pricing[0].amount',
          `pricing[0].amount is not used by the ${model} model. Use unitAmount.`,
        ),
      )
    })

    it('lets only a subscription include quantities', () => {
      expect(plans({ ...sub, includes: { seats: 3, calls: 0 } }).ok).toBe(true)
      expect(
        fieldsOf(plans({ plan: 'a', model: 'license', amount: 1, includes: { seats: 3 } })),
      ).toEqual(['pricing[0].includes'])
      expect(fieldsOf(plans({ ...sub, includes: { Seats: 3 } }))).toEqual([
        'pricing[0].includes.Seats',
      ])
      expect(fieldsOf(plans({ ...sub, includes: { seats: -1 } }))).toEqual([
        'pricing[0].includes.seats',
      ])
      expect(fieldsOf(plans({ ...sub, includes: { seats: 1.5 } }))).toEqual([
        'pricing[0].includes.seats',
      ])
      expect(fieldsOf(plans({ ...sub, includes: [] }))).toEqual(['pricing[0].includes'])
      expect(fieldsOf(plans({ ...sub, includes: 5 }))).toEqual(['pricing[0].includes'])
      const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`q${i}`, 1]))
      expect(fieldsOf(plans({ ...sub, includes: many }))).toEqual(['pricing[0].includes'])
    })

    it.each([
      -1,
      1.5,
      '100',
      null,
      Number.POSITIVE_INFINITY,
      Number.NaN,
      2_147_483_648,
      2 ** 53,
      [100],
    ])('refuses the amount %j', (amount) => {
      expect(fieldsOf(plans({ ...sub, amount }))).toEqual(['pricing[0].amount'])
      expect(fieldsOf(plans({ ...use, unitAmount: amount }))).toEqual(['pricing[0].unitAmount'])
    })

    it.each([0, 1, 2_147_483_647])('accepts the amount %d, in whole cents', (amount) => {
      expect(plans({ ...sub, amount }).ok).toBe(true)
    })

    it('refuses an unknown model and lists the models', () => {
      expect(plans({ plan: 'a', model: 'hourly', amount: 1 })).toEqual(
        refused(
          'pricing[0].model',
          'pricing[0].model must be one of: subscription, usage, outcome, license.',
        ),
      )
    })

    it('refuses a plan name used twice, and names the second', () => {
      expect(plans(sub, use, { ...sub, amount: 5 })).toEqual(
        refused('pricing[2].plan', 'pricing[2].plan "basic" is used twice.'),
      )
    })

    it.each(['', 'Basic', 'two words', '-basic', 'basic-', 'a--b', 'x'.repeat(41), 5])(
      'refuses the plan name %j',
      (plan) => {
        expect(fieldsOf(plans({ ...sub, plan }))).toEqual(['pricing[0].plan'])
      },
    )

    it.each(['Calls', '1calls', 'calls-made', '', 'x'.repeat(65)])(
      'refuses the meter %j',
      (meter) => {
        expect(fieldsOf(plans({ ...use, meter }))).toEqual(['pricing[0].meter'])
      },
    )

    it('names the plan that is wrong among several', () => {
      expect(fieldsOf(plans(sub, { ...use, unitAmount: -2 }, 5))).toEqual([
        'pricing[1].unitAmount',
        'pricing[2]',
      ])
    })
  })

  it('reads -0 as 0 in a price', () => {
    const result = accepted(
      validateManifest(set('pricing', [{ plan: 'a', model: 'subscription', amount: -0 }])),
    )
    expect(Object.is(result.pricing[0]?.amount, 0)).toBe(true)
  })

  describe('evals', () => {
    it.each([
      'evals/notes.yaml',
      'main.yml',
      'a/b/c/suite.json',
      'evals/v2.1/notes.yaml',
      '_x/y.yaml',
    ])('accepts the suite %s', (suite) => {
      expect(validateManifest(set('evals.suite', suite)).ok).toBe(true)
    })

    it.each([
      '/etc/passwd.yaml',
      '../x.yaml',
      'a/../b.yaml',
      './x.yaml',
      'a//b.yaml',
      'a/b/',
      'x.txt',
      'x',
      'x.yaml.exe',
      'C:\\x.yaml',
      'a\\b.yaml',
      'https://a.acme-labs.dev/x.yaml',
      'a b.yaml',
      '.hidden.yaml',
      'a/b/c/d/e/f/g/h/i.yaml',
      `${'a'.repeat(200)}.yaml`,
      '',
      5,
      null,
    ])('refuses the suite %j', (suite) => {
      expect(fieldsOf(validateManifest(set('evals.suite', suite)))).toEqual(['evals.suite'])
    })

    it.each([0.01, 0.5, 0.85, 0.9, 1])('accepts the pass rate %d', (rate) => {
      expect(validateManifest(set('evals.minPassRate', rate)).ok).toBe(true)
    })

    it.each([
      0,
      -0.5,
      1.01,
      2,
      0.855,
      0.001,
      0.850000001,
      0.999999999,
      0.1 + 0.2,
      '0.9',
      null,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      [0.9],
    ])('refuses the pass rate %j', (rate) => {
      expect(validateManifest(set('evals.minPassRate', rate))).toEqual(
        refused(
          'evals.minPassRate',
          expect.stringMatching(
            /^evals\.minPassRate must be (a number above 0|a string)/,
          ) as unknown as string,
        ),
      )
    })

    it('needs both fields', () => {
      expect(fieldsOf(validateManifest(set('evals', {})))).toEqual([
        'evals.suite',
        'evals.minPassRate',
      ])
    })
  })

  describe('steward', () => {
    it('is optional, and says which plans a listing can be run under', () => {
      expect(validateManifest(set('steward', { eligible: false })).ok).toBe(true)
      expect(validateManifest(set('steward', { eligible: false, plans: [] })).ok).toBe(true)
      expect(
        validateManifest(set('steward', { eligible: true, plans: ['setup', 'operate'] })).ok,
      ).toBe(true)
    })

    it('needs a plan when it is eligible, and none when it is not', () => {
      expect(validateManifest(set('steward', { eligible: true }))).toEqual(
        refused(
          'steward.plans',
          'steward.plans must name at least one plan when steward.eligible is true.',
        ),
      )
      expect(fieldsOf(validateManifest(set('steward', { eligible: true, plans: [] })))).toEqual([
        'steward.plans',
      ])
      expect(
        fieldsOf(validateManifest(set('steward', { eligible: false, plans: ['care'] }))),
      ).toEqual(['steward.plans'])
    })

    it.each(['gold', 'Care', 5, null])('refuses the plan %j', (plan) => {
      expect(
        fieldsOf(validateManifest(set('steward', { eligible: true, plans: ['care', plan] }))),
      ).toEqual(['steward.plans[1]'])
    })

    it('needs eligible to be true or false', () => {
      expect(fieldsOf(validateManifest(set('steward', { plans: ['care'] })))).toEqual([
        'steward.eligible',
      ])
      expect(
        fieldsOf(validateManifest(set('steward', { eligible: 'true', plans: ['care'] }))),
      ).toEqual(['steward.eligible'])
    })
  })

  describe('several problems', () => {
    it('names every one of them, in the order of the schema', () => {
      const bad = set(
        'evals.minPassRate',
        2,
        set('permissions.tools', ['Bad'], set('slug', 'X', set('version', '1.0'))),
      )
      expect(problemsOf(validateManifest(bad)).map((p) => p.field)).toEqual([
        'slug',
        'version',
        'permissions.tools[0]',
        'evals.minPassRate',
      ])
    })

    it('stops at fifty and says there are more', () => {
      const many = set(
        'permissions.tools',
        Array.from({ length: 100 }, () => 'BAD'),
      )
      const problems = problemsOf(validateManifest(many))

      expect(problems).toHaveLength(51)
      expect(problems[50]).toEqual({
        field: 'manifest',
        message: 'There are more problems. Fix these first.',
      })
    })

    it('says nothing is wrong when nothing is', () => {
      expect(problemsOf(validateManifest(good()))).toEqual([])
    })
  })
})

describe('parseManifest', () => {
  const text = (value: unknown = good()) => JSON.stringify(value)

  it('reads the text of a valid file, with or without a byte order mark', () => {
    expect(accepted(parseManifest(text()))).toEqual(good())
    expect(parseManifest(`\uFEFF${text(good())}`).ok).toBe(true)
    expect(parseManifest(JSON.stringify(good(), null, 2)).ok).toBe(true)
  })

  it.each([null, undefined, 5, {}, ['x'], true])(
    'refuses %j, which is not the text of a file',
    (value) => {
      expect(parseManifest(value)).toEqual(
        refused('manifest', 'The manifest must be the text of a JSON file.'),
      )
    },
  )

  it.each([
    '',
    '{',
    '{"slug":',
    'not json',
    "{'slug':'x'}",
    '{"a":1,}',
    '[1,]',
    'undefined',
    '{"a":NaN}',
  ])('says that %j is not valid JSON', (body) => {
    const result = parseManifest(body)
    expect(fieldsOf(result)).toEqual(['manifest'])
    expect(problemsOf(result)[0]?.message).toMatch(/^The file is not valid JSON\./)
    expect(problemsOf(result)[0]?.message.length).toBeLessThan(260)
  })

  it('reads JSON that is not an object as a manifest that is not an object', () => {
    for (const body of ['null', '[]', '5', '"x"', 'true']) {
      expect(parseManifest(body)).toEqual(refused('manifest', 'The manifest must be an object.'))
    }
  })

  it('refuses a file over the size limit, counted in bytes, and takes one at the limit', () => {
    const pad = (bytes: number) => {
      const base = text(set('evals.suite', 'x.yaml'))
      return `${base.slice(0, -1)}${' '.repeat(bytes - base.length)}}`
    }

    expect(parseManifest(pad(MAX_MANIFEST_BYTES)).ok).toBe(true)
    expect(parseManifest(pad(MAX_MANIFEST_BYTES + 1))).toEqual(
      refused('manifest', 'The file is larger than 256 KB.'),
    )
    const wide = `{"slug":"${'é'.repeat(MAX_MANIFEST_BYTES / 2)}"}`
    expect(wide.length).toBeLessThan(MAX_MANIFEST_BYTES)
    expect(fieldsOf(parseManifest(wide))).toEqual(['manifest'])
  })

  describe('a key twice in an object', () => {
    it.each([
      ['at the top', '{"slug":"a-b-c","slug":"x-y-z"}', 'slug'],
      [
        'in the permissions, where a reviewer would read the first',
        '{"permissions":{"tools":["a.b"],"tools":[]}}',
        'tools',
      ],
      ['spelled with an escape', '{"slug":"a","\\u0073lug":"b"}', 'slug'],
      ['in an object in a list', '{"pricing":[{"plan":"a","plan":"b"}]}', 'plan'],
      ['after a list', '{"a":[1,2,{"b":1}],"a":2}', 'a'],
      ['after a string with a comma', '{"a":"x,y","a":2}', 'a'],
      ['called __proto__', '{"__proto__":1,"__proto__":2}', '__proto__'],
      ['that is empty', '{"":1,"":2}', '""'],
      ['ending in a backslash', '{"a\\\\":1,"a\\\\":2}', '"a\\\\"'],
      ['after a nested object', '{"a":{"b":1},"a":2}', 'a'],
      ['after a string value', '{"a":"x","a":"y"}', 'a'],
    ])('is refused %s', (_label, body, key) => {
      expect(parseManifest(body)).toEqual(
        refused('manifest', `The key ${key} appears twice in an object. Keep one.`),
      )
    })

    it.each([
      '{"a":1,"b":2}',
      '[{"a":1},{"a":2}]',
      '{"a":{"x":1},"b":{"x":2}}',
      '{"a":"a","b":"a"}',
      '{"a":["a","a"],"b":1}',
      '{"a":"x\\",\\"a\\":1","b":2}',
      '{"a":"{\\"a\\":1}","b":"]"}',
      '{"a":[{"b":1},{"b":2}],"c":[1,2,3]}',
      '{"":1,"x":{"":2}}',
      '{"a\\\\":1,"b":"a\\\\"}',
      '{"a":{"b":"c"},"c":1}',
      '{"a":"b","c":{"b":1}}',
    ])('is not mistaken for one in %s', (body) => {
      // The same answer as for the parsed JSON: nothing is said about a key twice.
      expect(parseManifest(body)).toEqual(validateManifest(JSON.parse(body)))
    })

    it('is found in a real manifest, whatever the layout', () => {
      const body = text().replace('"evals":', '"slug":"other-slug","evals":')
      expect(parseManifest(body)).toEqual(
        refused('manifest', 'The key slug appears twice in an object. Keep one.'),
      )
      expect(
        parseManifest(
          JSON.stringify(good(), null, '\t').replace('"type"', '"slug": "z-z-z",\n"type"'),
        ).ok,
      ).toBe(false)
    })
  })
})

describe('validateListingDraft', () => {
  const draft = (over: Record<string, unknown> = {}) => ({
    kind: 'agent',
    name: 'Acme Notes',
    slug: 'acme-notes',
    ...over,
  })

  it('creates a listing from its kind, name and slug, the rest not added yet', () => {
    expect(accepted(validateListingDraft(draft()))).toEqual({
      kind: 'agent',
      name: 'Acme Notes',
      slug: 'acme-notes',
      description: null,
      docsUrl: null,
      supportContact: null,
      screenshots: [],
    })
  })

  it('reads null as a detail that was not added, as a saved row gives it', () => {
    const row = draft({ description: null, docsUrl: null, supportContact: null, screenshots: null })
    expect(validateListingDraft(row).ok).toBe(true)
    expect(fieldsOf(validateListingDraft(draft({ kind: null, name: null, slug: null })))).toEqual([
      'kind',
      'name',
      'slug',
    ])
  })

  it('reads every detail, and returns the text trimmed and normalised', () => {
    const result = accepted(
      validateListingDraft(
        draft({
          name: '  Cafe\u0301 Notes  ',
          description: '  Takes notes in meetings.\nAnd files them for you.  ',
          docsUrl: 'https://docs.acme-labs.dev/notes',
          supportContact: 'help@acme-labs.dev',
          screenshots: [{ ref: 'listings/shot-1.png', alt: ' The notes list ' }],
        }),
      ),
    )

    expect(result.name).toBe('Caf\u00e9 Notes')
    expect(result.description).toBe('Takes notes in meetings.\nAnd files them for you.')
    expect(result.screenshots).toEqual([{ ref: 'listings/shot-1.png', alt: 'The notes list' }])
  })

  it.each([null, undefined, [], 'x', 5])('refuses %j', (input) => {
    expect(validateListingDraft(input)).toEqual(
      refused('listing', 'The listing must be an object.'),
    )
  })

  it('names the listing, not a manifest, when there are too many problems', () => {
    const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`extra${i}`, 1]))
    const problems = problemsOf(validateListingDraft(draft(many)))
    expect(problems.at(-1)).toEqual({
      field: 'listing',
      message: 'There are more problems. Fix these first.',
    })
  })

  it('names a field it does not know, such as the id of a saved row', () => {
    expect(fieldsOf(validateListingDraft(draft({ id: 'lst_1', orgId: ORG })))).toEqual([
      'id',
      'orgId',
    ])
  })

  it.each([
    '',
    'ab',
    'a\nb',
    '\u200b\u200b\u200b',
    '   ',
    'x'.repeat(81),
    'a\u0000b',
    'a\u202eb c',
    5,
    null,
  ])('refuses the name %j', (name) => {
    expect(fieldsOf(validateListingDraft(draft({ name })))).toEqual(['name'])
  })

  it('refuses a name that only looks like it has letters', () => {
    for (const name of [
      '\u3164\u3164\u3164',
      '\u2800\u2800\u2800',
      '\u{1d159}\u{1d159}\u{1d159}',
      '\ue000\ue001\ue002',
      '\u034f\ufe0f\u3164',
    ]) {
      expect(fieldsOf(validateListingDraft(draft({ name })))).toEqual(['name'])
    }
    expect(validateListingDraft(draft({ name: 'Notes\u3164Plus' })).ok).toBe(true)
    expect(validateListingDraft(draft({ name: '❤️ Notes' })).ok).toBe(true)
  })

  it('refuses a name of marks with nothing to sit on', () => {
    for (const name of ['\u0301\u0301\u0301', '\u0301\u0302\u0303\u0304']) {
      expect(fieldsOf(validateListingDraft(draft({ name })))).toEqual(['name'])
    }
    expect(validateListingDraft(draft({ name: 'Cafe\u0301 Notes' })).ok).toBe(true)
    expect(validateListingDraft(draft({ name: '東京 Notes' })).ok).toBe(true)
    expect(validateListingDraft(draft({ name: 'مفكرة' })).ok).toBe(true)
  })

  it('refuses line separators, zero-width characters and byte order marks in a name', () => {
    for (const name of [
      'abc\u2028def',
      'abc\u2029def',
      'abc\u200bdef',
      'abc\u2060def',
      'abc\ufeffdef',
    ]) {
      expect(fieldsOf(validateListingDraft(draft({ name })))).toEqual(['name'])
    }
  })

  it('counts the length in characters: an emoji is one', () => {
    expect(validateListingDraft(draft({ name: '😀😀😀' })).ok).toBe(true)
    expect(validateListingDraft(draft({ name: '😀'.repeat(80) })).ok).toBe(true)
    expect(validateListingDraft(draft({ name: '😀'.repeat(81) })).ok).toBe(false)
  })

  it.each([
    'short',
    'a\u0000'.repeat(20),
    'x'.repeat(4001),
    'line\u202eline of text that is long',
    5,
  ])('refuses the description %j', (description) => {
    expect(fieldsOf(validateListingDraft(draft({ description })))).toEqual(['description'])
  })

  it('keeps line breaks and tabs in a description, and no other control character', () => {
    expect(
      validateListingDraft(draft({ description: `${'word '.repeat(5)}\n\t${'more '.repeat(3)}` }))
        .ok,
    ).toBe(true)
    expect(validateListingDraft(draft({ description: `${'word '.repeat(5)}\u0007bell` })).ok).toBe(
      false,
    )
  })

  it('needs docs and a support contact that are addresses people can use', () => {
    expect(fieldsOf(validateListingDraft(draft({ docsUrl: 'http://docs.acme-labs.dev' })))).toEqual(
      ['docsUrl'],
    )
    expect(fieldsOf(validateListingDraft(draft({ docsUrl: 'https://localhost/docs' })))).toEqual([
      'docsUrl',
    ])
    for (const contact of [
      'help@acme-labs.dev',
      'a.b+c@sub.acme-labs.dev',
      'Help.Desk@Acme-Labs.dev',
      "o'neil_x-y@acme-labs.dev",
      'https://acme-labs.dev/support',
    ]) {
      expect(validateListingDraft(draft({ supportContact: contact })).ok).toBe(true)
    }
    for (const contact of [
      '.a@acme-labs.dev',
      'a.@acme-labs.dev',
      'help',
      'help@',
      '@acme-labs.dev',
      'a b@acme-labs.dev',
      'a@b',
      'a@@b.dev',
      'a..b@acme-labs.dev',
      'a@acme-labs.dev,b@acme-labs.dev',
      'http://acme-labs.dev',
      '<a@acme-labs.dev>',
      'a\u0000b@acme-labs.dev',
      '"a b"@acme-labs.dev',
      'a@localhost',
      'a@db.internal',
      'a@box.local',
      'a@10.0.0.5',
      'a@[10.0.0.5]',
      'a@acme-labs.dev.',
      'help@\u212acme-labs.dev',
      'help@ac\u212ame-labs.dev',
      'help@acm\u00e9-labs.dev',
      'a@-acme.dev',
      `${'a'.repeat(65)}@acme-labs.dev`,
      `a@${'b'.repeat(250)}.dev`,
      ' a@acme-labs.dev',
      5,
    ]) {
      expect(fieldsOf(validateListingDraft(draft({ supportContact: contact })))).toEqual([
        'supportContact',
      ])
    }
  })

  describe('screenshots', () => {
    const shots = (...items: unknown[]) => validateListingDraft(draft({ screenshots: items }))

    it('need a description for people who cannot see them', () => {
      expect(shots({ ref: 'listings/a.png' })).toEqual(
        refused('screenshots[0].alt', 'screenshots[0].alt is required.'),
      )
      expect(fieldsOf(shots({ ref: 'listings/a.png', alt: 'png' }))).toEqual(['screenshots[0].alt'])
      expect(fieldsOf(shots({ ref: 'listings/a.png', alt: '\u200b'.repeat(10) }))).toEqual([
        'screenshots[0].alt',
      ])
      expect(fieldsOf(shots({ ref: 'listings/a.png', alt: 'a\nb long enough' }))).toEqual([
        'screenshots[0].alt',
      ])
    })

    it.each([
      'listings/a.png',
      'a.jpg',
      'x/y/z.webp',
      'a.GIF',
      'a.jpeg',
      'https://img.acme-labs.dev/a',
    ])('accept the reference %s', (ref) => {
      expect(shots({ ref, alt: 'The notes list' }).ok).toBe(true)
    })

    it.each([
      '/a.png',
      '../a.png',
      'a/../b.png',
      'a.txt',
      'a',
      'a//b.png',
      'a b.png',
      'http://img.acme-labs.dev/a.png',
      'javascript:x',
      'https://127.0.0.1/a.png',
      'data:image/png;base64,AAAA',
      '',
      5,
    ])('refuse the reference %j', (ref) => {
      expect(fieldsOf(shots({ ref, alt: 'The notes list' }))).toEqual(['screenshots[0].ref'])
    })

    it('are at most eight', () => {
      const one = { ref: 'a.png', alt: 'The notes list' }
      expect(
        validateListingDraft(draft({ screenshots: Array.from({ length: 8 }, () => one) })).ok,
      ).toBe(true)
      expect(
        fieldsOf(
          validateListingDraft(draft({ screenshots: Array.from({ length: 9 }, () => one) })),
        ),
      ).toEqual(['screenshots'])
    })
  })
})

describe('checkListingForSubmit', () => {
  const stored = (over: Partial<StoredListing> = {}): StoredListing => ({
    id: 'lst_1',
    orgId: ORG,
    kind: 'agent',
    name: 'Acme Notes',
    slug: 'acme-notes',
    description: 'Takes notes in meetings and files them.',
    docsUrl: 'https://docs.acme-labs.dev/notes',
    supportContact: 'help@acme-labs.dev',
    screenshots: null,
    ...over,
  })

  it('passes a listing with a description, docs and a support contact, screenshots or not', () => {
    expect(checkListingForSubmit(stored()).ok).toBe(true)
  })

  it.each(['description', 'docsUrl', 'supportContact'])('names %s when it is missing', (key) => {
    expect(checkListingForSubmit(stored({ [key]: null }))).toEqual(
      refused(key, `${key} is required before a version can be submitted.`),
    )
  })

  it('names all of what is missing at once', () => {
    expect(
      fieldsOf(
        checkListingForSubmit(stored({ description: null, docsUrl: null, supportContact: null })),
      ),
    ).toEqual(['description', 'docsUrl', 'supportContact'])
  })

  it('reads what is saved strictly: a stored detail that does not read is refused', () => {
    expect(fieldsOf(checkListingForSubmit(stored({ docsUrl: 'http://x.acme-labs.dev' })))).toEqual([
      'docsUrl',
    ])
    expect(checkListingForSubmit(null as never).ok).toBe(false)
    expect(checkListingForSubmit(undefined as never).ok).toBe(false)
    expect(fieldsOf(checkListingForSubmit(stored({ kind: 'package' as never })))).toEqual(['kind'])
  })
})

// --- Who may publish ---------------------------------------------------------------------

const org = (over: Partial<PublisherOrg> = {}): PublisherOrg => ({
  id: ORG,
  kind: 'publisher',
  handle: 'acme-labs',
  terms: { version: TERMS, acceptedAt: '2027-01-10T10:00:00.000Z', acceptedBy: USER },
  ...over,
})
const actor = (over: Partial<PublisherActor> = {}): PublisherActor => ({
  userId: USER,
  orgId: ORG,
  role: 'owner',
  ...over,
})
const context = (over: Partial<PublishContext> = {}): PublishContext => ({
  actor: actor(),
  org: org(),
  now: NOW,
  currentTermsVersion: TERMS,
  ...over,
})

describe('checkPublishAccess', () => {
  it.each(['owner', 'member'] as const)(
    'lets a %s of a publisher that accepted the terms publish',
    (role) => {
      expect(accepted(checkPublishAccess(context({ actor: actor({ role }) })))).toEqual({
        userId: USER,
        orgId: ORG,
        handle: 'acme-labs',
      })
    },
  )

  it.each(['approver', 'finance', 'admin', '', undefined, null, 'OWNER'])(
    'does not let the role %j publish',
    (role) => {
      expect(checkPublishAccess(context({ actor: actor({ role: role as never }) }))).toEqual(
        refused('actor', 'Only an owner or a member of the publisher can do this.'),
      )
    },
  )

  it('lets a certified developer publish from the same account: only the membership counts', () => {
    // One person: a certified developer, a member of a buyer, and a member of a publisher.
    const developer = { ...actor({ role: 'member' }), tier: 'certified', roles: ['developer'] }
    const asMemberOf = (orgId: OrganizationId) => ({ ...developer, orgId }) as PublisherActor

    expect(accepted(checkPublishAccess(context({ actor: asMemberOf(ORG) })))).toEqual({
      userId: USER,
      orgId: ORG,
      handle: 'acme-labs',
    })
    // The same account, acting for the buyer it also belongs to, can't publish for it.
    const buyer = org({ id: OTHER_ORG, kind: 'buyer' })
    expect(checkPublishAccess(context({ actor: asMemberOf(OTHER_ORG), org: buyer }))).toEqual(
      refused('organization', 'Only a publisher organization can publish.'),
    )
    // Being a certified developer is not what lets them: a member without it can publish too.
    expect(checkPublishAccess(context({ actor: actor({ role: 'member' }) })).ok).toBe(true)
  })

  it('throws when it is given no context, which is the caller’s bug', () => {
    for (const bad of [null, undefined, 'context']) {
      expect(() => checkPublishAccess(bad as never)).toThrow(
        new RangeError('context is required: the actor, the organization, now and the terms'),
      )
    }
  })

  it.each(['buyer', 'studio', 'nxgp', '', undefined, null] as const)(
    'is only for a publisher organization, not %j',
    (kind) => {
      expect(checkPublishAccess(context({ org: org({ kind: kind as never }) }))).toEqual(
        refused('organization', 'Only a publisher organization can publish.'),
      )
    },
  )

  it('refuses a person who acts for another organization', () => {
    expect(checkPublishAccess(context({ actor: actor({ orgId: OTHER_ORG }) }))).toEqual(
      refused('actor', 'This person does not act for this organization.'),
    )
  })

  it.each([undefined, null, '', 'usr_1', USER.toLowerCase(), 5])(
    'refuses a person or an organization whose id is %j',
    (id) => {
      const unread = refused(
        'actor',
        'Who is acting, and for which organization, could not be read.',
      )
      expect(checkPublishAccess(context({ actor: actor({ userId: id as never }) }))).toEqual(unread)
      expect(checkPublishAccess(context({ actor: actor({ orgId: id as never }) }))).toEqual(unread)
      expect(checkPublishAccess(context({ org: org({ id: id as never }) }))).toEqual(unread)
    },
  )

  it('refuses when the actor or the organization is missing', () => {
    expect(checkPublishAccess(context({ actor: null as never })).ok).toBe(false)
    expect(checkPublishAccess(context({ org: undefined as never })).ok).toBe(false)
  })

  it.each([null, undefined, '', 'Acme Labs', 'ab', 'x'.repeat(65), 5])(
    'needs a valid name to publish under, not %j',
    (handle) => {
      expect(checkPublishAccess(context({ org: org({ handle: handle as never }) }))).toEqual(
        refused('organization', 'The publisher has no valid name to publish under.'),
      )
    },
  )

  describe('the publisher terms', () => {
    it('have to be accepted', () => {
      expect(checkPublishAccess(context({ org: org({ terms: null }) }))).toEqual(
        refused('terms', 'The publisher terms have not been accepted.'),
      )
    })

    it('have to be the current version: new terms have to be accepted again', () => {
      const old = org({
        terms: { version: 'v2', acceptedAt: '2027-01-10T10:00:00.000Z', acceptedBy: USER },
      })
      expect(checkPublishAccess(context({ org: old }))).toEqual(
        refused('terms', 'The publisher terms have changed. Accept the current terms first.'),
      )
      expect(checkPublishAccess(context({ org: old, currentTermsVersion: 'v2' })).ok).toBe(true)
    })

    it.each([
      [{ version: TERMS, acceptedAt: 'yesterday', acceptedBy: USER }],
      [{ version: TERMS, acceptedAt: '2027-01-10 10:00:00+00', acceptedBy: USER }],
      [{ version: TERMS, acceptedAt: '2027-02-30T10:00:00Z', acceptedBy: USER }],
      [{ version: TERMS, acceptedAt: '2027-03-01T09:05:00.001Z', acceptedBy: USER }],
      [{ version: TERMS, acceptedAt: null, acceptedBy: USER }],
      [{ version: TERMS, acceptedAt: '2027-01-10T10:00:00Z', acceptedBy: null }],
      [{ version: TERMS, acceptedAt: '2027-01-10T10:00:00Z', acceptedBy: 'usr_1' }],
      [{ version: null, acceptedAt: '2027-01-10T10:00:00Z', acceptedBy: USER }],
      [{}],
      ['accepted'],
    ])('are not taken as accepted when the record reads %j', (terms) => {
      expect(checkPublishAccess(context({ org: org({ terms: terms as never }) }))).toEqual(
        refused('terms', 'The record of accepting the publisher terms could not be read.'),
      )
    })

    it('allow for clocks a few minutes apart, and no more', () => {
      const at = (acceptedAt: string) =>
        org({ terms: { version: TERMS, acceptedAt, acceptedBy: USER } })
      expect(checkPublishAccess(context({ org: at('2027-03-01T09:05:00.000Z') })).ok).toBe(true)
      expect(checkPublishAccess(context({ org: at('2027-03-01T09:05:00.001Z') })).ok).toBe(false)
    })

    it('treat a terms column that was not read as not accepted', () => {
      expect(checkPublishAccess(context({ org: org({ terms: undefined as never }) })).ok).toBe(
        false,
      )
    })
  })

  it('throws on a bad now or a bad terms setting, which are the caller’s bugs', () => {
    for (const now of ['yesterday', '2027-03-01 09:00:00', '', null, undefined]) {
      expect(() => checkPublishAccess(context({ now: now as never }))).toThrow(RangeError)
    }
    for (const version of ['', null, undefined, 'x'.repeat(41), 5]) {
      expect(() => checkPublishAccess(context({ currentTermsVersion: version as never }))).toThrow(
        /^currentTermsVersion must be/,
      )
    }
  })
})

describe('acceptPublisherTerms', () => {
  const accept = (over: Partial<PublisherOrg> = {}, options: Record<string, unknown> = {}) =>
    acceptPublisherTerms(org({ terms: null, ...over }), {
      actor: actor(),
      now: NOW,
      termsVersion: TERMS,
      currentTermsVersion: TERMS,
      ...options,
    })

  it('records the terms with who accepted them and when, and an event with no names in it', () => {
    const result = accepted(accept())

    expect(result.terms).toEqual({ version: TERMS, acceptedAt: NOW, acceptedBy: USER })
    expect(result.org.terms).toEqual(result.terms)
    expect(result.event).toEqual({
      type: 'publisher.terms_accepted',
      orgId: ORG,
      termsVersion: TERMS,
    })
    expect(result.replaced).toBeNull()
    expect(checkPublishAccess(context({ org: result.org })).ok).toBe(true)
  })

  it('stores the time in UTC, and keeps what else the organization has', () => {
    const saved = { ...org({ terms: null }), name: 'Acme Labs' }
    const result = accepted(
      acceptPublisherTerms(saved, {
        actor: actor(),
        now: '2027-03-01T14:30:00.000+05:30',
        termsVersion: TERMS,
        currentTermsVersion: TERMS,
      }),
    )

    expect(result.terms.acceptedAt).toBe(NOW)
    expect(result.org.name).toBe('Acme Labs')
    expect(saved.terms).toBeNull()
  })

  it('is for an owner: a member can publish, but the terms bind the organization', () => {
    expect(accept({}, { actor: actor({ role: 'member' }) })).toEqual(
      refused('actor', 'Only an owner of the publisher can accept the terms for it.'),
    )
    for (const role of ['approver', 'finance', undefined]) {
      expect(accept({}, { actor: actor({ role: role as never }) }).ok).toBe(false)
    }
  })

  it('is for the current version only', () => {
    expect(accept({}, { termsVersion: 'v2' })).toEqual(
      refused('terms', 'These are not the current publisher terms.'),
    )
    expect(accept({}, { termsVersion: undefined })).toEqual(
      refused('terms', 'These are not the current publisher terms.'),
    )
  })

  it.each([
    [{}],
    [{ version: TERMS }],
    ['accepted'],
    [{ version: 'v2', acceptedAt: 'x', acceptedBy: USER }],
  ])('does not write over a record of the terms that does not read: %j', (terms) => {
    expect(accept({ terms: terms as never })).toEqual(
      refused('terms', 'The record of the publisher terms could not be read.'),
    )
  })

  it('does not accept the same terms twice, so the first record stays', () => {
    expect(accept({ terms: org().terms })).toEqual(
      refused('terms', 'The current publisher terms are already accepted.'),
    )
  })

  it('accepts new terms over an older version, and not when the column was not read', () => {
    const old = { version: 'v2', acceptedAt: '2026-01-10T10:00:00.000Z', acceptedBy: OTHER_USER }
    const result = accepted(accept({ terms: old }))
    expect(result.terms.version).toBe(TERMS)
    // The older acceptance comes back, so whoever saves this keeps it.
    expect(result.replaced).toEqual(old)
    expect(result.event).toEqual({
      type: 'publisher.terms_accepted',
      orgId: ORG,
      termsVersion: TERMS,
    })
    expect(accept({ terms: undefined as never })).toEqual(
      refused('terms', 'The record of the publisher terms could not be read.'),
    )
  })

  it('is only for a publisher organization, and the right one', () => {
    expect(accept({ kind: 'buyer' })).toEqual(
      refused('organization', 'Only a publisher organization can publish.'),
    )
    expect(accept({}, { actor: actor({ orgId: OTHER_ORG }) })).toEqual(
      refused('actor', 'This person does not act for this organization.'),
    )
    expect(accept({}, { actor: actor({ userId: 'usr_1' as never }) }).ok).toBe(false)
  })

  it('throws when it is given no options', () => {
    for (const bad of [null, undefined]) {
      expect(() => acceptPublisherTerms(org({ terms: null }), bad as never)).toThrow(
        new RangeError('options are required: the actor, now and the terms versions'),
      )
    }
  })

  it('throws on a bad now or terms setting', () => {
    expect(() => accept({}, { now: 'x' })).toThrow(RangeError)
    expect(() => accept({}, { currentTermsVersion: '' })).toThrow(RangeError)
  })
})

// --- Versions and submitting -------------------------------------------------------------

describe('compareVersions', () => {
  it('compares by number, not as text', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0)
    expect(compareVersions('1.9.0', '1.10.0')).toBeLessThan(0)
    expect(compareVersions('2.0.0', '10.0.0')).toBeLessThan(0)
    expect(compareVersions('0.0.9', '0.0.10')).toBeLessThan(0)
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0)
    expect(compareVersions('1.0.0', '0.99.99')).toBeGreaterThan(0)
  })

  it.each([
    ['1.2', '1.2.3'],
    ['1.2.3', 'x'],
    ['1.2.3-beta', '1.2.3'],
    ['', '1.0.0'],
  ])('throws on %j and %j, which are not versions', (a, b) => {
    expect(() => compareVersions(a as string, b as string)).toThrow(RangeError)
  })
})

const listing = (over: Partial<StoredListing> = {}): StoredListing => ({
  id: 'lst_1',
  orgId: ORG,
  kind: 'agent',
  name: 'Acme Notes',
  slug: 'acme-notes',
  description: 'Takes notes in meetings and files them.',
  docsUrl: 'https://docs.acme-labs.dev/notes',
  supportContact: 'help@acme-labs.dev',
  screenshots: null,
  ...over,
})

const manifestAt = (version: string, over: Record<string, unknown> = {}) => ({
  ...good(),
  version,
  ...over,
})

const stored = (
  version: string,
  status = 'draft',
  over: Partial<StoredVersion> = {},
): StoredVersion => ({
  id: `ver_${version}`,
  listingId: 'lst_1',
  version,
  // Tests also store statuses the schema doesn't have, to see them refused.
  status: status as VersionStatus,
  manifest: manifestAt(version),
  ...over,
})

describe('checkVersionUpload', () => {
  const upload = (
    manifest: unknown,
    versions: StoredVersion[] = [],
    over: Partial<PublishContext> = {},
    l = listing(),
  ) => checkVersionUpload(l, versions, manifest, context(over))

  it('takes the first version of a listing, and says everything in it is new', () => {
    const result = accepted(upload(manifestAt('1.0.0')))

    expect(result.replaces).toBeNull()
    expect(result.manifest.version).toBe('1.0.0')
    expect(result.event).toEqual({
      type: 'version.uploaded',
      orgId: ORG,
      listingId: 'lst_1',
      version: '1.0.0',
    })
    expect(result.changes.fields).toContain('permissions.tools')
    expect(result.changes.broadened.tools).toEqual(['notes.read', 'notes.write'])
    expect(result.comparedWith).toBeNull()
  })

  it('takes a higher version, and says what changed from the one before', () => {
    const next = manifestAt('1.1.0', {
      permissions: {
        tools: ['notes.read', 'notes.write', 'mail.send'],
        dataClasses: ['PII'],
        egress: ['api.acme-labs.dev'],
      },
    })
    const result = accepted(upload(next, [stored('1.0.0', 'certified')]))

    expect(result.replaces).toBeNull()
    expect(result.changes).toEqual({
      fields: ['permissions.tools'],
      broadened: {
        tools: ['mail.send'],
        dataClasses: [],
        egress: [],
        residency: [],
        residencyClaimDropped: false,
      },
    })
    expect(result.comparedWith).toEqual({ version: '1.0.0', readable: true })
  })

  it('compares with the latest certified version, not one that no one passed', () => {
    const wide = {
      tools: ['notes.read', 'notes.write', 'shell.exec'],
      dataClasses: ['PII', 'PHI'],
      egress: ['api.acme-labs.dev', 'x.acme-labs.dev'],
    }
    for (const status of ['draft', 'submitted', 'in_review', 'rejected', 'withdrawn'] as const) {
      const versions = [
        stored('1.0.0', 'certified'),
        stored('1.1.0', status, { manifest: manifestAt('1.1.0', { permissions: wide }) }),
      ]
      const result = accepted(upload(manifestAt('1.2.0', { permissions: wide }), versions))

      // What 1.1.0 added was never passed, so it still shows as new.
      expect(result.comparedWith).toEqual({ version: '1.0.0', readable: true })
      expect(result.changes.broadened).toEqual({
        tools: ['shell.exec'],
        dataClasses: ['PHI'],
        egress: ['x.acme-labs.dev'],
        residency: [],
        residencyClaimDropped: false,
      })
    }
  })

  it('shows everything as new when no version is certified yet', () => {
    const versions = [stored('1.0.0', 'rejected'), stored('1.1.0', 'submitted')]
    const result = accepted(upload(manifestAt('1.2.0'), versions))

    expect(result.comparedWith).toBeNull()
    expect(result.changes.broadened.tools).toEqual(['notes.read', 'notes.write'])
  })

  it('does not call it broader when neither version has a residency claim', () => {
    const without = (version: string) => manifestAt(version, { compliance: { hipaaBaa: false } })
    const certified = stored('1.0.0', 'certified', { manifest: without('1.0.0') })

    expect(accepted(upload(without('1.1.0'), [certified])).changes.broadened).toMatchObject({
      residency: [],
      residencyClaimDropped: false,
    })
  })

  it('reads residency as a limit: dropping it is broader, adding one is not', () => {
    const noClaim = manifestAt('1.1.0', { compliance: { hipaaBaa: false } })
    const withClaim = manifestAt('1.1.0')
    const certifiedWithout = stored('1.0.0', 'certified', {
      manifest: manifestAt('1.0.0', { compliance: { hipaaBaa: false } }),
    })

    expect(accepted(upload(withClaim, [certifiedWithout])).changes.broadened).toMatchObject({
      residency: [],
      residencyClaimDropped: false,
    })
    expect(
      accepted(upload(noClaim, [stored('1.0.0', 'certified')])).changes.broadened,
    ).toMatchObject({
      residency: [],
      residencyClaimDropped: true,
    })
  })

  it('does not take a certified manifest saved under the wrong row as the one that passed', () => {
    const wide = { tools: ['notes.read', 'shell.exec'], dataClasses: [], egress: [] }
    for (const over of [
      { version: '9.0.0' },
      { slug: 'other-notes' },
      { publisher: 'someone-else' },
      { type: 'component' },
    ]) {
      const odd = stored('1.0.0', 'certified', {
        manifest: manifestAt('1.0.0', { permissions: wide, ...over }),
      })
      const result = accepted(upload(manifestAt('1.2.0', { permissions: wide }), [odd]))

      expect(result.comparedWith).toEqual({ version: '1.0.0', readable: false })
      expect(result.changes.broadened.tools).toEqual(['notes.read', 'shell.exec'])
    }
  })

  it('names a new region where data is kept as broader', () => {
    const next = manifestAt('1.1.0', {
      compliance: {
        hipaaBaa: false,
        soc2: 'type1',
        residency: ['us', 'de', 'jp'],
      },
    })
    const result = accepted(upload(next, [stored('1.0.0', 'certified')]))

    expect(result.changes.broadened.residency).toEqual(['jp'])
  })

  it('reads the file as text too, and gives the same answer as for the parsed JSON', () => {
    const text = JSON.stringify(manifestAt('1.0.0'))
    expect(upload(text)).toEqual(upload(JSON.parse(text)))
    expect(fieldsOf(upload('{"slug":'))).toEqual(['manifest'])
  })

  it('names every field of an invalid manifest, and saves nothing', () => {
    const result = upload(
      manifestAt('1.0.0', { pricing: [], evals: { suite: '/x.yaml', minPassRate: 3 } }),
    )

    expect(fieldsOf(result)).toEqual(['pricing', 'evals.suite', 'evals.minPassRate'])
  })

  describe('a manifest for the wrong listing or publisher', () => {
    it('names the slug, type or publisher that does not match', () => {
      expect(upload(manifestAt('1.0.0', { slug: 'other-notes' }))).toEqual(
        refused('slug', 'slug is "other-notes", but this listing\'s slug is "acme-notes".'),
      )
      expect(upload(manifestAt('1.0.0', { type: 'component' }))).toEqual(
        refused('type', 'type is "component", but this listing is a agent.'),
      )
      expect(upload(manifestAt('1.0.0', { publisher: 'someone-else' }))).toEqual(
        refused(
          'publisher',
          'publisher is "someone-else", but this organization publishes as "acme-labs".',
        ),
      )
    })

    it('names all of them at once', () => {
      expect(
        fieldsOf(
          upload(manifestAt('1.0.0', { slug: 'x-y-z', type: 'blueprint', publisher: 'zzz' })),
        ),
      ).toEqual(['slug', 'type', 'publisher'])
    })

    it('refuses a listing of another publisher', () => {
      expect(upload(manifestAt('1.0.0'), [], {}, listing({ orgId: OTHER_ORG }))).toEqual(
        refused('listing', 'This listing belongs to another publisher.'),
      )
    })

    it.each([
      null,
      { id: '' },
      { id: 'lst_1', slug: 5 },
      { id: 'lst_1', slug: 'a-b-c', kind: 'package' },
    ])('refuses a listing that does not read: %j', (bad) => {
      expect(upload(manifestAt('1.0.0'), [], {}, bad as never)).toEqual(
        refused('listing', 'The listing could not be read.'),
      )
    })
  })

  describe('the order of versions', () => {
    it.each(['1.0.1', '1.1.0', '2.0.0', '1.10.0'])('takes %s after 1.0.0 and 1.9.9', (version) => {
      expect(
        upload(manifestAt(version), [stored('1.0.0', 'certified'), stored('1.9.9', 'submitted')])
          .ok,
      ).toBe(version === '2.0.0' || version === '1.10.0')
    })

    it.each(['1.9.8', '1.9.9', '0.1.0', '1.0.0'])(
      'refuses %s, which is not higher than 1.9.9',
      (version) => {
        const versions = [stored('1.0.0', 'certified'), stored('1.9.9', 'certified')]
        const result = upload(manifestAt(version), versions)

        expect(result.ok).toBe(false)
        expect(problemsOf(result)[0]?.field).toBe('version')
      },
    )

    it('says which version it has to beat, and that a submitted one is never changed', () => {
      const versions = [stored('1.0.0', 'certified'), stored('1.5.0', 'submitted')]

      expect(upload(manifestAt('1.4.0'), versions)).toEqual(
        refused('version', 'The version must be higher than the latest one, 1.5.0.'),
      )
      expect(upload(manifestAt('1.5.0'), versions)).toEqual(
        refused('version', 'Version 1.5.0 was already submitted. Upload a higher version.'),
      )
      expect(upload(manifestAt('1.0.0'), versions)).toEqual(
        refused('version', 'Version 1.0.0 was already submitted. Upload a higher version.'),
      )
    })

    it('counts a draft as a version: a new one has to be higher', () => {
      expect(upload(manifestAt('1.2.0'), [stored('1.3.0')]).ok).toBe(false)
      expect(upload(manifestAt('1.4.0'), [stored('1.3.0')]).ok).toBe(true)
    })

    it('replaces a draft of the same version, which is not yet submitted', () => {
      const versions = [stored('1.0.0', 'certified'), stored('1.1.0', 'draft')]
      const result = accepted(upload(manifestAt('1.1.0'), versions))

      expect(result.replaces).toBe('ver_1.1.0')
    })

    it('can replace a draft that is lower than another draft, of its own version only', () => {
      const versions = [stored('1.0.0', 'draft'), stored('2.0.0', 'draft')]

      expect(accepted(upload(manifestAt('1.0.0'), versions)).replaces).toBe('ver_1.0.0')
    })

    it('does not replace a draft below a submitted version, which could never be submitted', () => {
      const versions = [stored('1.0.0', 'draft'), stored('2.0.0', 'certified')]

      expect(upload(manifestAt('1.0.0'), versions)).toEqual(
        refused('version', 'A higher version was already submitted. Upload a new, higher version.'),
      )
    })

    it.each(['rejected', 'certified', 'in_review', 'submitted', '', 'anything'])(
      'never replaces a version that is %j',
      (status) => {
        expect(upload(manifestAt('1.0.0'), [stored('1.0.0', status)]).ok).toBe(false)
      },
    )
  })

  describe('the saved versions', () => {
    it.each([
      ['a version twice', [stored('1.0.0'), stored('1.0.0', 'certified', { id: 'ver_x' })]],
      ['a version of another listing', [stored('1.0.0', 'draft', { listingId: 'lst_9' })]],
      ['a version number that does not read', [stored('1.0', 'draft')]],
      ['a version with a pre-release', [stored('1.0.0-beta', 'draft')]],
      ['a missing id', [stored('1.0.0', 'draft', { id: '' })]],
      [
        'an id twice',
        [stored('1.0.0', 'certified'), stored('1.1.0', 'draft', { id: 'ver_1.0.0' })],
      ],
      ['a missing status', [stored('1.0.0', null as never)]],
      ['a null entry', [null as never]],
      ['something that is not a list', {} as never],
      ['nothing at all', null as never],
    ])('are refused with %s, rather than guessed at', (_label, versions) => {
      expect(upload(manifestAt('3.0.0'), versions)).toEqual(
        refused('version', 'The saved versions of this listing could not be read.'),
      )
    })

    it('tolerate a saved manifest that no longer reads, and say everything is new', () => {
      const broken = stored('1.0.0', 'certified', { manifest: { nonsense: true } })
      const result = accepted(upload(manifestAt('1.1.0'), [broken]))

      expect(result.changes.broadened.tools).toEqual(['notes.read', 'notes.write'])
      // The reviewer is told why everything shows as changed.
      expect(result.comparedWith).toEqual({
        version: '1.0.0',
        readable: false,
      })
    })
  })

  it('checks who may publish before anything else', () => {
    const result = upload(manifestAt('1.0.0'), [], { actor: actor({ role: 'finance' }) })

    expect(result).toEqual(
      refused('actor', 'Only an owner or a member of the publisher can do this.'),
    )
    expect(upload({ nonsense: true }, [], { org: org({ terms: null }) })).toEqual(
      refused('terms', 'The publisher terms have not been accepted.'),
    )
  })

  it('does not change what it was given', () => {
    const versions = Object.freeze([Object.freeze(stored('1.0.0', 'certified'))])
    const manifest = Object.freeze(structuredClone(manifestAt('1.1.0')))

    expect(upload(manifest, versions as never).ok).toBe(true)
  })
})

describe('submitVersion', () => {
  const submit = (
    id = 'ver_1.0.0',
    versions: StoredVersion[] = [stored('1.0.0')],
    over: Partial<PublishContext> = {},
    l = listing(),
  ) => submitVersion(l, id, versions, context(over))

  it('submits a draft: the version is saved as submitted, with an item for the certification queue', () => {
    const result = accepted(submit())

    expect(result.version).toEqual({
      ...stored('1.0.0'),
      status: 'submitted',
      submittedAt: NOW,
      submittedBy: USER,
    })
    expect(result.queueItem).toEqual({
      listingId: 'lst_1',
      versionId: 'ver_1.0.0',
      orgId: ORG,
      kind: 'agent',
      version: '1.0.0',
      submittedAt: NOW,
      submittedBy: USER,
      changes: expect.objectContaining({ fields: expect.arrayContaining(['permissions.tools']) }),
      comparedWith: null,
      // What the reviewer reviews stays as it was submitted, whatever changes later.
      details: accepted(checkListingForSubmit(listing())),
    })
    expect(result.event).toEqual({
      type: 'version.submitted',
      orgId: ORG,
      listingId: 'lst_1',
      version: '1.0.0',
    })
  })

  it('puts what changed since the version before in the queue item, for the reviewer', () => {
    const next = stored('1.1.0', 'draft', {
      manifest: manifestAt('1.1.0', {
        permissions: {
          tools: ['notes.read'],
          dataClasses: ['PII', 'PHI'],
          egress: ['api.acme-labs.dev', 'x.acme-labs.dev'],
        },
      }),
    })
    const result = accepted(submit('ver_1.1.0', [stored('1.0.0', 'certified'), next]))

    expect(result.queueItem.changes).toEqual({
      fields: ['permissions.tools', 'permissions.dataClasses', 'permissions.egress'],
      broadened: {
        tools: [],
        dataClasses: ['PHI'],
        egress: ['x.acme-labs.dev'],
        residency: [],
        residencyClaimDropped: false,
      },
    })
    expect(result.queueItem.comparedWith).toEqual({
      version: '1.0.0',
      readable: true,
    })
  })

  it('stores the time in UTC, and keeps the other fields of the saved version', () => {
    const extra = { ...stored('1.0.0'), notes: 'kept' }
    const result = accepted(submit('ver_1.0.0', [extra], { now: '2027-03-01T14:30:00.000+05:30' }))

    expect(result.version.submittedAt).toBe(NOW)
    expect((result.version as { notes?: string }).notes).toBe('kept')
    expect(extra.status).toBe('draft')
  })

  it('submits a version once: the saved version is no longer a draft', () => {
    const first = accepted(submit())

    expect(submit('ver_1.0.0', [first.version])).toEqual(
      refused('version', 'This version was already submitted.'),
    )
  })

  it.each(['submitted', 'in_review', 'certified', 'rejected', 'withdrawn'] as const)(
    'does not submit a version that is %s',
    (status) => {
      expect(submit('ver_1.0.0', [stored('1.0.0', status)])).toEqual(
        refused('version', 'This version was already submitted.'),
      )
    },
  )

  it.each(['', 'Draft', 'approved', null])(
    'reads a status of %j as a saved version that does not read',
    (status) => {
      expect(submit('ver_1.0.0', [stored('1.0.0', status as never)])).toEqual(
        refused('version', 'The saved versions of this listing could not be read.'),
      )
    },
  )

  it('refuses a version that is not one of the listing’s', () => {
    expect(submit('ver_9.9.9')).toEqual(
      refused('version', 'This version is not one of the listing’s versions.'),
    )
    expect(submit(null as never)).toEqual(
      refused('version', 'This version is not one of the listing’s versions.'),
    )
    expect(submit('ver_1.0.0', [])).toEqual(
      refused('version', 'This version is not one of the listing’s versions.'),
    )
  })

  it('refuses a listing without a description, docs or a support contact, and names them', () => {
    expect(
      submit(
        'ver_1.0.0',
        [stored('1.0.0')],
        {},
        listing({ description: null, supportContact: null }),
      ),
    ).toEqual({
      ok: false,
      problems: [
        {
          field: 'description',
          message: 'description is required before a version can be submitted.',
        },
        {
          field: 'supportContact',
          message: 'supportContact is required before a version can be submitted.',
        },
      ],
    })
  })

  describe('a saved manifest is checked again', () => {
    it('refuses one that no longer reads, naming the field', () => {
      const broken = stored('1.0.0', 'draft', {
        manifest: manifestAt('1.0.0', { evals: { suite: 'x', minPassRate: 1 } }),
      })
      expect(fieldsOf(submit('ver_1.0.0', [broken]))).toEqual(['evals.suite'])
      for (const manifest of [null, undefined, 'text', []]) {
        expect(submit('ver_1.0.0', [stored('1.0.0', 'draft', { manifest })]).ok).toBe(false)
      }
    })

    it('refuses one that is for another listing or publisher', () => {
      const other = stored('1.0.0', 'draft', {
        manifest: manifestAt('1.0.0', { slug: 'other-notes', publisher: 'someone-else' }),
      })

      expect(fieldsOf(submit('ver_1.0.0', [other]))).toEqual(['slug', 'publisher'])
    })

    it('refuses one whose version is not the version it is saved under', () => {
      const wrong = stored('1.0.0', 'draft', { manifest: manifestAt('1.0.1') })

      expect(submit('ver_1.0.0', [wrong])).toEqual(
        refused('version', 'version is "1.0.1" in the manifest, but "1.0.0" in the listing.'),
      )
    })
  })

  it('refuses a listing of another publisher, and a person who may not publish', () => {
    expect(submit('ver_1.0.0', [stored('1.0.0')], {}, listing({ orgId: OTHER_ORG }))).toEqual(
      refused('listing', 'This listing belongs to another publisher.'),
    )
    for (const role of ['finance', 'approver', undefined]) {
      expect(
        submit('ver_1.0.0', [stored('1.0.0')], { actor: actor({ role: role as never }) }).ok,
      ).toBe(false)
    }
    expect(submit('ver_1.0.0', [stored('1.0.0')], { actor: actor({ role: 'member' }) }).ok).toBe(
      true,
    )
  })

  it('needs the current terms, whoever submits', () => {
    const stale = org({
      terms: { version: 'v2', acceptedAt: '2027-01-10T10:00:00.000Z', acceptedBy: USER },
    })

    expect(submit('ver_1.0.0', [stored('1.0.0')], { org: stale })).toEqual(
      refused('terms', 'The publisher terms have changed. Accept the current terms first.'),
    )
  })

  it('does not queue a left-over lower draft after a higher version was submitted', () => {
    const versions = [stored('1.0.0'), stored('2.0.0', 'submitted')]

    expect(submit('ver_1.0.0', versions)).toEqual(
      refused('version', 'A higher version was already submitted. Upload a new, higher version.'),
    )
    // A lower version that is still a draft next to a higher draft is not blocked.
    expect(submit('ver_1.0.0', [stored('1.0.0'), stored('2.0.0')]).ok).toBe(true)
  })

  it('refuses saved versions that do not read', () => {
    expect(
      submit('ver_1.0.0', [stored('1.0.0'), stored('1.0.0', 'draft', { id: 'ver_b' })]),
    ).toEqual(refused('version', 'The saved versions of this listing could not be read.'))
  })

  it('does not change what it was given', () => {
    const versions = Object.freeze([Object.freeze(stored('1.0.0'))]) as unknown as StoredVersion[]

    expect(submit('ver_1.0.0', versions).ok).toBe(true)
  })

  it('decides nothing about the version: it only queues it', () => {
    const result = accepted(submit())

    expect(Object.keys(result).sort()).toEqual(['event', 'queueItem', 'version'])
    expect(result.version.status).toBe('submitted')
  })
})

describe('manifestChanges', () => {
  const m = (over: Record<string, unknown> = {}) =>
    accepted(validateManifest({ ...good(), ...over })) as Manifest

  it('says everything is new for a first version, and nothing for an identical one', () => {
    expect(manifestChanges(null, m()).fields).toEqual([
      'interfaces.a2a',
      'interfaces.mcp',
      'permissions.tools',
      'permissions.dataClasses',
      'permissions.egress',
      'compliance.hipaaBaa',
      'compliance.soc2',
      'compliance.residency',
      'pricing',
      'evals.suite',
      'evals.minPassRate',
      'steward.eligible',
      'steward.plans',
    ])
    expect(manifestChanges(m(), m())).toEqual({
      fields: [],
      broadened: {
        tools: [],
        dataClasses: [],
        egress: [],
        residency: [],
        residencyClaimDropped: false,
      },
    })
  })

  it('does not count a new version number, or the same lists in another order', () => {
    const reordered = m({
      version: '9.9.9',
      permissions: {
        tools: ['notes.write', 'notes.read'],
        dataClasses: ['PII'],
        egress: ['api.acme-labs.dev'],
      },
      compliance: {
        hipaaBaa: false,
        soc2: 'type1',
        residency: ['de', 'us'],
      },
      pricing: [...(good().pricing as object[])].reverse(),
    })

    expect(manifestChanges(m(), reordered).fields).toEqual([])
  })

  it('names a change to pricing, the evals, the interfaces and a claim', () => {
    const next = m({
      interfaces: { mcp: { serverJson: 'https://agents.acme-labs.dev/notes/server.json' } },
      pricing: [{ plan: 'basic', model: 'subscription', amount: 1600 }],
      evals: { suite: 'evals/notes.yaml', minPassRate: 0.9 },
      compliance: {
        hipaaBaa: true,
        soc2: 'type1',
        residency: ['us', 'de'],
      },
    })

    expect(manifestChanges(m(), next).fields).toEqual([
      'interfaces.a2a',
      'compliance.hipaaBaa',
      'pricing',
      'evals.minPassRate',
    ])
  })

  it('lists what the new version can reach that the old one could not, sorted', () => {
    const next = m({
      permissions: {
        tools: ['notes.read', 'zeta.run', 'alpha.run'],
        dataClasses: ['PII', 'PCI', 'PHI'],
        egress: ['b.acme-labs.dev', 'api.acme-labs.dev', 'a.acme-labs.dev'],
      },
    })

    expect(manifestChanges(m(), next).broadened).toEqual({
      tools: ['alpha.run', 'zeta.run'],
      dataClasses: ['PCI', 'PHI'],
      egress: ['a.acme-labs.dev', 'b.acme-labs.dev'],
      residency: [],
      residencyClaimDropped: false,
    })
  })

  it('does not call it broader when something is taken away', () => {
    const next = m({ permissions: { tools: [], dataClasses: [], egress: [] } })

    expect(manifestChanges(m(), next)).toEqual({
      fields: ['permissions.tools', 'permissions.dataClasses', 'permissions.egress'],
      broadened: {
        tools: [],
        dataClasses: [],
        egress: [],
        residency: [],
        residencyClaimDropped: false,
      },
    })
  })

  it('notices a claim that was added or taken away', () => {
    const without = accepted(validateManifest(set('compliance', undefined)))
    const withIt = m()

    expect(manifestChanges(without, withIt).fields).toEqual([
      'compliance.hipaaBaa',
      'compliance.soc2',
      'compliance.residency',
    ])
    expect(manifestChanges(withIt, without).fields).toEqual([
      'compliance.hipaaBaa',
      'compliance.soc2',
      'compliance.residency',
    ])
  })
})

describe('events', () => {
  it('fit the outbox, and carry no names or text', () => {
    const regex = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/
    const events = [
      accepted(
        acceptPublisherTerms(org({ terms: null }), {
          actor: actor(),
          now: NOW,
          termsVersion: TERMS,
          currentTermsVersion: TERMS,
        }),
      ).event,
      accepted(checkVersionUpload(listing(), [], manifestAt('1.0.0'), context())).event,
      accepted(submitVersion(listing(), 'ver_1.0.0', [stored('1.0.0')], context())).event,
      accepted(createListing({ kind: 'agent', name: 'Acme Notes', slug: 'acme-notes' }, context()))
        .event,
      accepted(updateListing(listing(), { name: 'Acme Notes Two' }, context())).event,
    ]
    expect(events.map((event) => event.type)).toEqual([
      'publisher.terms_accepted',
      'version.uploaded',
      'version.submitted',
      'listing.created',
      'listing.updated',
    ])

    for (const event of events) {
      expect(event.type).toMatch(regex)
      expect(
        Object.keys(event).every((key) =>
          ['type', 'orgId', 'listingId', 'version', 'termsVersion'].includes(key),
        ),
      ).toBe(true)
    }
  })
})

describe('limits and messages, exactly', () => {
  const draft = (over: Record<string, unknown> = {}) => ({
    kind: 'agent',
    name: 'Acme Notes',
    slug: 'acme-notes',
    ...over,
  })
  const one = (result: RuleResult<unknown>) => problemsOf(result)
  const plans = (...items: unknown[]) => validateManifest(set('pricing', items))
  const sub = { plan: 'basic', model: 'subscription', amount: 100 }
  const use = { plan: 'metered', model: 'usage', meter: 'calls', unitAmount: 2 }
  const card = (agentCard: unknown) => validateManifest(set('interfaces', { a2a: { agentCard } }))
  const shot = (screenshot: unknown) => validateListingDraft(draft({ screenshots: [screenshot] }))

  it('names the data classes the schema has', () => {
    expect(DATA_CLASSES).toEqual(['PII', 'PHI', 'PCI', 'financial', 'credentials'])
    for (const dataClass of ['PII', 'PHI', 'PCI', 'financial', 'credentials']) {
      expect(validateManifest(set('permissions.dataClasses', [dataClass])).ok).toBe(true)
    }
  })

  it.each([
    [set('slug', 5), 'slug', 'slug must be a string.'],
    [
      set('slug', 'A'),
      'slug',
      'slug must be 3 to 64 lowercase letters, digits and single hyphens.',
    ],
    [
      set('version', '1.0'),
      'version',
      'version must be a version such as 2.3.1, with whole numbers and no leading zeros.',
    ],
    [
      set('compliance.hipaaBaa', 1),
      'compliance.hipaaBaa',
      'compliance.hipaaBaa must be true or false.',
    ],
    [set('permissions.tools', 'x'), 'permissions.tools', 'permissions.tools must be a list.'],
    [
      set('permissions.tools', ['X']),
      'permissions.tools[0]',
      'permissions.tools[0] must be a lowercase tool name such as files.read.',
    ],
    [
      set('permissions.egress', ['localhost']),
      'permissions.egress[0]',
      'permissions.egress[0] must be a public host name in lowercase, without a scheme or a path.',
    ],
    [
      set('permissions.egress', [5]),
      'permissions.egress[0]',
      'permissions.egress[0] must be a string.',
    ],
    [
      set('compliance.residency', ['usa']),
      'compliance.residency[0]',
      'compliance.residency[0] must be a two-letter lowercase region code such as de.',
    ],
    [
      set('evals.suite', 'x.txt'),
      'evals.suite',
      'evals.suite must be a relative path to a .yaml, .yml or .json file, such as evals/main.yaml.',
    ],
    [
      set('evals.suite', `${'a'.repeat(196)}.yaml`),
      'evals.suite',
      'evals.suite must be a relative path to a .yaml, .yml or .json file, such as evals/main.yaml.',
    ],
    [
      set('steward', { eligible: false, plans: ['care'] }),
      'steward.plans',
      'steward.plans must be empty when steward.eligible is false.',
    ],
  ])('says exactly what is wrong (%#)', (input, field, message) => {
    expect(one(validateManifest(input))).toEqual([{ field, message }])
  })

  it.each([
    [
      { ...sub, amount: -1 },
      'pricing[0].amount',
      'pricing[0].amount must be a whole number from 0 to 2147483647.',
    ],
    [
      { ...sub, plan: 'A' },
      'pricing[0].plan',
      'pricing[0].plan must be lowercase letters and digits, with a single - or _ between words.',
    ],
    [
      { ...use, meter: 'A' },
      'pricing[0].meter',
      'pricing[0].meter must be a lowercase name such as items_done.',
    ],
    [{ ...sub, includes: 5 }, 'pricing[0].includes', 'pricing[0].includes must be an object.'],
    [
      { ...sub, includes: { A: 1 } },
      'pricing[0].includes.A',
      'pricing[0].includes.A must be named with a lowercase name such as seats.',
    ],
    [
      { ...sub, meter: 'calls' },
      'pricing[0].meter',
      'pricing[0].meter is not used by the subscription model.',
    ],
    [
      { ...use, includes: {} },
      'pricing[0].includes',
      'pricing[0].includes is not used by the usage model.',
    ],
  ])('says exactly what is wrong with a price (%#)', (plan, field, message) => {
    expect(one(plans(plan))).toEqual([{ field, message }])
  })

  it('says how many includes a plan can have', () => {
    const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`q${i}`, 1]))
    const twenty = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`q${i}`, 1]))

    expect(one(plans({ ...sub, includes: many }))).toEqual([
      { field: 'pricing[0].includes', message: 'pricing[0].includes must have 20 items or fewer.' },
    ])
    expect(plans({ ...sub, includes: twenty }).ok).toBe(true)
  })

  it('needs a plan name and a model in every price', () => {
    expect(one(plans({ model: 'subscription', amount: 1 }))).toEqual([
      { field: 'pricing[0].plan', message: 'pricing[0].plan is required.' },
    ])
    expect(one(plans({ plan: 'a', amount: 1 }))).toEqual([
      { field: 'pricing[0].model', message: 'pricing[0].model is required.' },
    ])
  })

  it.each([
    [5, 'interfaces.a2a.agentCard must be a string.'],
    [
      'https://a.acme-labs.dev/a b',
      'interfaces.a2a.agentCard must be an https address with a public host name, up to 2048 characters, without spaces.',
    ],
    [
      'https://a.acme-labs.dev/\u0001',
      'interfaces.a2a.agentCard must be an https address with a public host name, up to 2048 characters, without spaces.',
    ],
    ['https://', 'interfaces.a2a.agentCard must be an https address with a public host name.'],
    [
      'https://:secret@a.acme-labs.dev/x',
      'interfaces.a2a.agentCard must be an https address with a public host name and no user name or password.',
    ],
    [
      'https://someone@a.acme-labs.dev/x',
      'interfaces.a2a.agentCard must be an https address with a public host name and no user name or password.',
    ],
    [
      'https://ac\u212ame-labs.dev/x',
      'interfaces.a2a.agentCard must be an https address with a public host name, written as https://host/path, with the host in plain letters.',
    ],
  ])('says exactly what is wrong with the address %j', (address, message) => {
    expect(one(card(address))).toEqual([{ field: 'interfaces.a2a.agentCard', message }])
  })

  it('takes an address of 2048 characters, and not one more', () => {
    const base = 'https://a.acme-labs.dev/'
    expect(card(base + 'a'.repeat(2048 - base.length)).ok).toBe(true)
    expect(card(base + 'a'.repeat(2049 - base.length)).ok).toBe(false)
  })

  it('names a wildcard host and says to list each host', () => {
    for (const host of ['*.acme-labs.dev', 'api.*.dev', '*']) {
      expect(one(validateManifest(set('permissions.egress', ['a.acme-labs.dev', host])))).toEqual([
        {
          field: 'permissions.egress[1]',
          message:
            "permissions.egress[1] is a wildcard host, which isn't allowed. List each host the listing calls.",
        },
      ])
    }
  })

  it('takes a host name of 253 characters, and not one more', () => {
    const labels = `${'a'.repeat(63)}.`.repeat(3)
    const at253 = `${labels}${'b'.repeat(57)}.dev`
    const at254 = `${labels}${'b'.repeat(58)}.dev`
    expect(at253.length).toBe(253)
    expect(validateManifest(set('permissions.egress', [at253])).ok).toBe(true)
    expect(validateManifest(set('permissions.egress', [at254])).ok).toBe(false)
    expect(card(`https://${at253}/x`).ok).toBe(true)
    expect(card(`https://${at254}/x`).ok).toBe(false)
  })

  it('reads an internal name only as the end of a host', () => {
    for (const host of ['local.acme-labs.dev', 'internal-tools.acme-labs.dev', 'lan-party.dev']) {
      expect(card(`https://${host}/x`).ok).toBe(true)
    }
    for (const host of ['box.localdomain', 'nas.home.arpa', 'localhost', 'x.lan']) {
      expect(card(`https://${host}/x`).ok).toBe(false)
    }
  })

  it.each([
    ['permissions.tools', 'a'.repeat(80), 'a'.repeat(81)],
    ['pricing', [{ ...sub, plan: 'a'.repeat(40) }], [{ ...sub, plan: 'a'.repeat(41) }]],
    ['pricing', [{ ...use, meter: 'a'.repeat(64) }], [{ ...use, meter: 'a'.repeat(65) }]],
    [
      'pricing',
      [{ ...sub, includes: { [`${'a'.repeat(64)}`]: 1 } }],
      [{ ...sub, includes: { [`${'a'.repeat(65)}`]: 1 } }],
    ],
    [
      'pricing',
      [{ ...sub, includes: { q: 2_147_483_647 } }],
      [{ ...sub, includes: { q: 2_147_483_648 } }],
    ],
    ['evals.suite', `${'a'.repeat(195)}.yaml`, `${'a'.repeat(196)}.yaml`],
    ['evals.suite', 'a/b/c/d/e/f/g/h.yaml', 'a/b/c/d/e/f/g/h/i.yaml'],
  ])('takes %s at its limit, and not past it', (path, atLimit, past) => {
    const wrap = (value: unknown) => (path === 'permissions.tools' ? [value] : value)
    expect(validateManifest(set(path, wrap(atLimit))).ok).toBe(true)
    expect(validateManifest(set(path, wrap(past))).ok).toBe(false)
  })

  it('takes a plan name of one character, and one region', () => {
    expect(plans({ ...sub, plan: 'a' }).ok).toBe(true)
    expect(validateManifest(set('compliance.residency', ['us'])).ok).toBe(true)
  })

  it('takes up to 50 hosts and 50 regions', () => {
    const hosts = (n: number) => Array.from({ length: n }, (_, i) => `h${i}.acme-labs.dev`)
    const letters = 'abcdefghijklmnopqrstuvwxyz'
    const regions = (n: number) =>
      Array.from({ length: n }, (_, i) => `${letters[Math.floor(i / 26)]}${letters[i % 26]}`)

    expect(validateManifest(set('permissions.egress', hosts(50))).ok).toBe(true)
    expect(one(validateManifest(set('permissions.egress', hosts(51))))).toEqual([
      { field: 'permissions.egress', message: 'permissions.egress must have 0 to 50 items.' },
    ])
    expect(validateManifest(set('compliance.residency', regions(50))).ok).toBe(true)
    expect(validateManifest(set('compliance.residency', regions(51))).ok).toBe(false)
  })

  it('takes pass rates that are not exact in binary', () => {
    for (const rate of [0.07, 0.29, 0.57, 0.58, 0.99]) {
      expect(validateManifest(set('evals.minPassRate', rate)).ok).toBe(true)
    }
  })

  it('does not name steward.plans twice when a plan is unknown and it is not eligible', () => {
    expect(
      fieldsOf(validateManifest(set('steward', { eligible: false, plans: ['gold'] }))),
    ).toEqual(['steward.plans[0]'])
  })

  it('returns only the fields that were given', () => {
    const value = accepted(
      validateManifest(
        set('steward', undefined, set('compliance', { soc2: 'type2' }, set('pricing', [use]))),
      ),
    )

    expect(Object.keys(value)).toEqual([
      'slug',
      'type',
      'version',
      'publisher',
      'interfaces',
      'permissions',
      'compliance',
      'pricing',
      'evals',
    ])
    expect(Object.keys(value.compliance ?? {})).toEqual(['soc2'])
    expect(Object.keys(value.pricing[0] ?? {})).toEqual(['plan', 'model', 'meter', 'unitAmount'])
    const flat = accepted(
      validateManifest(
        set('compliance', { hipaaBaa: true, residency: ['us'] }, set('pricing', [sub])),
      ),
    )
    expect(Object.keys(flat.compliance ?? {})).toEqual(['hipaaBaa', 'residency'])
    expect(Object.keys(flat.pricing[0] ?? {})).toEqual(['plan', 'model', 'amount'])
    expect(Object.keys(accepted(validateManifest(set('compliance', undefined))))).not.toContain(
      'compliance',
    )
  })

  it('reads only the object’s own fields, not ones it inherits', () => {
    Object.defineProperty(Object.prototype, 'steward', { value: 'inherited', configurable: true })
    try {
      expect(validateManifest(set('steward', undefined)).ok).toBe(true)
    } finally {
      delete (Object.prototype as Record<string, unknown>).steward
    }
  })

  it('shows a key of up to 40 characters as it is, and cuts a longer one', () => {
    expect(fieldsOf(validateManifest(set('k'.repeat(40), 1)))).toEqual(['k'.repeat(40)])
    expect(fieldsOf(validateManifest(set('k'.repeat(41), 1)))).toEqual([`"${'k'.repeat(40)}…"`])
  })

  it('cuts only a key over 40 characters, also when it is shown in quotes', () => {
    const spaced = `${'k'.repeat(19)} ${'k'.repeat(20)}`
    expect(spaced.length).toBe(40)
    expect(fieldsOf(validateManifest(set(spaced, 1)))).toEqual([JSON.stringify(spaced)])
  })

  it('says exactly what is wrong with an empty address and an empty host', () => {
    expect(one(card(''))).toEqual([
      {
        field: 'interfaces.a2a.agentCard',
        message:
          'interfaces.a2a.agentCard must be an https address with a public host name, up to 2048 characters, without spaces.',
      },
    ])
    expect(one(validateManifest(set('permissions.egress', [''])))).toEqual([
      {
        field: 'permissions.egress[0]',
        message:
          'permissions.egress[0] must be a public host name in lowercase, without a scheme or a path.',
      },
    ])
  })

  it('reads at most 20 includes, and names the size once', () => {
    const many = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`Q${i}`, 1]))
    const problems = one(plans({ ...sub, includes: many }))

    expect(problems).toHaveLength(21)
    expect(problems[0]?.field).toBe('pricing[0].includes')
    expect(problems.slice(1).map((p) => p.field)).toEqual(
      Array.from({ length: 20 }, (_, i) => `pricing[0].includes.Q${i}`),
    )
  })

  it('names only the repeated plan when steward is not eligible', () => {
    expect(
      fieldsOf(validateManifest(set('steward', { eligible: false, plans: ['care', 'care'] }))),
    ).toEqual(['steward.plans[1]'])
  })

  it('counts every problem past the fifty it lists', () => {
    const fifty = set(
      'permissions.tools',
      Array.from({ length: 50 }, () => 'BAD'),
    )
    expect(problemsOf(validateManifest(fifty))).toHaveLength(50)
    const fiftyOne = set(
      'slug',
      'X',
      set(
        'permissions.tools',
        Array.from({ length: 50 }, () => 'BAD'),
      ),
    )
    const problems = problemsOf(validateManifest(fiftyOne))
    expect(problems).toHaveLength(51)
    expect(problems[50]?.message).toBe('There are more problems. Fix these first.')
  })

  it('says why a file is not JSON, in the words of the parser', () => {
    const body = '{"slug": nope}'
    let parserSays = ''
    try {
      JSON.parse(body)
    } catch (error) {
      parserSays = (error as Error).message
    }
    expect(parseManifest(body)).toEqual(
      refused('manifest', `The file is not valid JSON. ${parserSays.slice(0, 200)}`),
    )
  })

  it('throws a clear message for a version that is not one', () => {
    expect(() => compareVersions('1.0', '1.0.0')).toThrow('A version must look like 2.3.1.')
    expect(() => checkPublishAccess(context({ now: 'yesterday' }))).toThrow(
      'now must be an ISO timestamp string with a time zone, got yesterday',
    )
  })

  describe('a listing', () => {
    it.each([
      [draft({ name: 5 }), 'name', 'name must be a string.'],
      [draft({ name: 'ab' }), 'name', 'name must be 3 to 80 characters on one line.'],
      [
        draft({ description: 'short' }),
        'description',
        'description must be 20 to 4000 characters.',
      ],
      [draft({ supportContact: 5 }), 'supportContact', 'supportContact must be a string.'],
      [
        draft({ supportContact: 'x' }),
        'supportContact',
        'supportContact must be an email address or an https address.',
      ],
      [
        draft({ screenshots: [{ ref: 'a.txt', alt: 'The notes list' }] }),
        'screenshots[0].ref',
        'screenshots[0].ref must be an https address, or a path to an image such as listings/shot-1.png.',
      ],
      [
        draft({ screenshots: [{ ref: 5, alt: 'The notes list' }] }),
        'screenshots[0].ref',
        'screenshots[0].ref must be a string.',
      ],
      [
        draft({ screenshots: [{ ref: `${'a'.repeat(297)}.png`, alt: 'The notes list' }] }),
        'screenshots[0].ref',
        'screenshots[0].ref must be an https address, or a path such as listings/shot-1.png.',
      ],
      [
        draft({ screenshots: [{ ref: 'a.png', alt: 'abcd' }] }),
        'screenshots[0].alt',
        "screenshots[0].alt must be 5 to 200 characters that describe the image for people who can't see it.",
      ],
      [
        draft({ screenshots: [{ alt: 'The notes list' }] }),
        'screenshots[0].ref',
        'screenshots[0].ref is required.',
      ],
    ])('says exactly what is wrong (%#)', (input, field, message) => {
      expect(one(validateListingDraft(input))).toEqual([{ field, message }])
    })

    it.each(['kind', 'name', 'slug'])('needs %s', (key) => {
      expect(one(validateListingDraft(draft({ [key]: undefined })))).toEqual([
        { field: key, message: `${key} is required.` },
      ])
    })

    it('takes texts and references at their limits, and not past them', () => {
      expect(validateListingDraft(draft({ description: 'd'.repeat(20) })).ok).toBe(true)
      expect(validateListingDraft(draft({ description: 'd'.repeat(19) })).ok).toBe(false)
      expect(validateListingDraft(draft({ description: 'd'.repeat(4000) })).ok).toBe(true)
      expect(shot({ ref: 'a.png', alt: 'abcde' }).ok).toBe(true)
      expect(shot({ ref: 'a.png', alt: 'a'.repeat(200) }).ok).toBe(true)
      expect(shot({ ref: 'a.png', alt: 'a'.repeat(201) }).ok).toBe(false)
      expect(shot({ ref: `${'a'.repeat(296)}.png`, alt: 'The notes list' }).ok).toBe(true)
      expect(shot({ ref: 'a/b/c/d/e/f/g/h.png', alt: 'The notes list' }).ok).toBe(true)
      expect(shot({ ref: 'a/b/c/d/e/f/g/h/i.png', alt: 'The notes list' }).ok).toBe(false)
      expect(shot({ ref: 'a.png.exe', alt: 'The notes list' }).ok).toBe(false)
      expect(validateListingDraft(draft({ screenshots: [] })).ok).toBe(true)
    })

    it('takes an email address at its limits, and not past them', () => {
      const domain = `${'d'.repeat(63)}.${'e'.repeat(63)}.${'f'.repeat(57)}.dev`
      const at254 = `${'a'.repeat(64)}@${domain}`
      expect(at254.length).toBe(254)
      expect(validateListingDraft(draft({ supportContact: at254 })).ok).toBe(true)
      expect(validateListingDraft(draft({ supportContact: `a${at254}` })).ok).toBe(false)
      expect(
        validateListingDraft(draft({ supportContact: `${'a'.repeat(64)}@acme-labs.dev` })).ok,
      ).toBe(true)
    })

    it('takes an email address with a one-letter name', () => {
      expect(validateListingDraft(draft({ supportContact: 'a@acme-labs.dev' })).ok).toBe(true)
    })

    it('does not read a host name without an @ as an email address', () => {
      for (const contact of ['acme-labs.dev', 'help.acme-labs.dev']) {
        expect(fieldsOf(validateListingDraft(draft({ supportContact: contact })))).toEqual([
          'supportContact',
        ])
      }
    })

    it('refuses an email address over 254 characters, even with a short local part', () => {
      const domain = `${'d'.repeat(63)}.${'e'.repeat(63)}.${'f'.repeat(58)}.dev`
      const at255 = `${'a'.repeat(64)}@${domain}`
      expect(at255.length).toBe(255)
      expect(validateListingDraft(draft({ supportContact: at255 })).ok).toBe(false)
    })

    it('refuses text in which nothing shows', () => {
      for (const name of ['\u0378\u0379\u0380', '\u200e\u200e\u200e']) {
        expect(fieldsOf(validateListingDraft(draft({ name })))).toEqual(['name'])
      }
      for (const description of ['\u200e\n'.repeat(15), '\u200e\u3000'.repeat(15)]) {
        expect(fieldsOf(validateListingDraft(draft({ description })))).toEqual(['description'])
      }
    })

    it('checks the screenshots of a saved listing before it is submitted', () => {
      expect(
        fieldsOf(checkListingForSubmit(listing({ screenshots: [{ ref: 'a.png', alt: 'x' }] }))),
      ).toEqual(['screenshots[0].alt'])
    })

    it('refuses a saved listing whose id or slug does not read', () => {
      const unread = refused('listing', 'The listing could not be read.')
      expect(checkVersionUpload(listing({ id: '' }), [], manifestAt('1.0.0'), context())).toEqual(
        unread,
      )
      expect(
        checkVersionUpload(listing({ slug: 5 as never }), [], manifestAt('1.0.0'), context()),
      ).toEqual(unread)
    })
  })

  describe('publisher', () => {
    it('takes a handle of 3 and of 64 characters', () => {
      for (const handle of ['abc', 'a'.repeat(64)]) {
        expect(checkPublishAccess(context({ org: org({ handle }) })).ok).toBe(true)
      }
    })

    it('takes a terms setting of 1 and of 40 characters, and not one with a line break', () => {
      for (const version of ['x', 'v'.repeat(40)]) {
        const terms = { version, acceptedAt: '2027-01-10T10:00:00.000Z', acceptedBy: USER }
        expect(
          checkPublishAccess(context({ org: org({ terms }), currentTermsVersion: version })).ok,
        ).toBe(true)
      }
      expect(() => checkPublishAccess(context({ currentTermsVersion: 'v\n' }))).toThrow(RangeError)
    })

    it.each(['2027-01-10T15:30:00+05:30', '2027-01-10T15:30:00+0530', '2027-01-10T05:00:00-05:00'])(
      'reads a time with the zone written as in %s',
      (acceptedAt) => {
        const terms = { version: TERMS, acceptedAt, acceptedBy: USER }
        expect(checkPublishAccess(context({ org: org({ terms }) })).ok).toBe(true)
      },
    )

    it.each([
      ' 2027-01-10T10:00:00Z',
      '2027-01-10T10:00:00Zjunk',
      'x2027-01-10T10:00:00Z',
      '2027-04-31T10:00:00Z',
      '2027-13-01T10:00:00Z',
      '2027-02-29T10:00:00Z',
      '2027-01-10T25:00:00Z',
      '2027-01-10T10:60:00Z',
      '2027-01-10T10:00:00',
    ])('does not read %j as a time', (acceptedAt) => {
      const terms = { version: TERMS, acceptedAt, acceptedBy: USER }
      expect(checkPublishAccess(context({ org: org({ terms }) }))).toEqual(
        refused('terms', 'The record of accepting the publisher terms could not be read.'),
      )
    })
  })

  describe('versions', () => {
    it('compares with the latest certified version, whatever order they are saved in', () => {
      for (const versions of [
        [stored('1.0.0', 'certified'), stored('1.1.0', 'certified')],
        [stored('1.1.0', 'certified'), stored('1.0.0', 'certified')],
      ]) {
        expect(
          accepted(checkVersionUpload(listing(), versions, manifestAt('1.2.0'), context()))
            .comparedWith,
        ).toEqual({ version: '1.1.0', readable: true })
      }
    })

    it('does not count plans saved in another order as a change', () => {
      const names = ['delta', 'alpha', 'charlie', 'bravo', 'echo']
      const priced = (order: string[]) =>
        accepted(
          validateManifest(
            set(
              'pricing',
              order.map((plan) => ({ ...sub, plan, amount: names.indexOf(plan) })),
            ),
          ),
        )
      const first = priced(names)
      for (const order of [
        [...names].reverse(),
        [...names].sort(),
        ['charlie', 'echo', 'alpha', 'delta', 'bravo'],
      ]) {
        expect(manifestChanges(first, priced(order)).fields).toEqual([])
      }
    })

    it('notices a change to the OpenAPI interface and to what a plan includes, not to its order', () => {
      const base = accepted(validateManifest(good()))
      const withSpec = accepted(
        validateManifest(
          set('interfaces.openapi', { spec: 'https://api.acme-labs.dev/openapi.json' }),
        ),
      )
      expect(manifestChanges(base, withSpec).fields).toEqual(['interfaces.openapi'])

      const includes = (value: Record<string, number>) =>
        accepted(validateManifest(set('pricing', [{ ...sub, includes: value }])))
      expect(manifestChanges(includes({ a: 1, b: 2 }), includes({ b: 2, a: 1 })).fields).toEqual([])
      expect(manifestChanges(includes({ a: 1, b: 2 }), includes({ a: 1, b: 3 })).fields).toEqual([
        'pricing',
      ])
    })
  })
})

describe('createListing and updateListing', () => {
  const details = { kind: 'agent', name: 'Acme Notes', slug: 'acme-notes' }

  it('creates a listing for the publisher of the person acting', () => {
    expect(accepted(createListing(details, context()))).toEqual({
      listing: {
        ...accepted(validateListingDraft(details)),
        orgId: ORG,
      },
      event: { type: 'listing.created', orgId: ORG },
    })
  })

  it('checks who may publish before it reads the details', () => {
    expect(
      createListing({ nonsense: true }, context({ actor: actor({ role: 'finance' }) })),
    ).toEqual(refused('actor', 'Only an owner or a member of the publisher can do this.'))
    expect(createListing(details, context({ org: org({ terms: null }) }))).toEqual(
      refused('terms', 'The publisher terms have not been accepted.'),
    )
    expect(createListing(details, context({ org: org({ kind: 'buyer' }) })).ok).toBe(false)
  })

  it('names every detail that is wrong', () => {
    expect(fieldsOf(createListing({ ...details, name: 'ab', slug: 'A B' }, context()))).toEqual([
      'name',
      'slug',
    ])
  })

  it('changes only the details given, and keeps the rest of the saved row', () => {
    const saved = { ...listing(), createdAt: '2027-01-01T00:00:00.000Z' }
    const result = accepted(
      updateListing(saved, { name: '  Acme Notes Pro ', docsUrl: null }, context()),
    )

    expect(result.listing).toEqual({
      ...saved,
      name: 'Acme Notes Pro',
      docsUrl: null,
      screenshots: [],
    })
    expect(result.event).toEqual({ type: 'listing.updated', orgId: ORG, listingId: 'lst_1' })
    expect(saved.name).toBe('Acme Notes')
  })

  it('does not change the kind or the slug, which manifests are checked against', () => {
    expect(updateListing(listing(), { slug: 'other-notes', kind: 'component' }, context())).toEqual(
      {
        ok: false,
        problems: [
          {
            field: 'slug',
            message:
              "slug can't be changed here. You can change: name, description, docsUrl, supportContact, screenshots.",
          },
          {
            field: 'kind',
            message:
              "kind can't be changed here. You can change: name, description, docsUrl, supportContact, screenshots.",
          },
        ],
      },
    )
    expect(
      fieldsOf(updateListing(listing(), { orgId: OTHER_ORG, id: 'lst_9' }, context())),
    ).toEqual(['orgId', 'id'])
  })

  it('refuses a change that leaves the listing wrong, and names the field', () => {
    expect(fieldsOf(updateListing(listing(), { description: 'short' }, context()))).toEqual([
      'description',
    ])
    expect(fieldsOf(updateListing(listing(), { supportContact: 'help' }, context()))).toEqual([
      'supportContact',
    ])
  })

  it.each([null, undefined, [], 'x', 5])('refuses changes that are %j', (changes) => {
    expect(updateListing(listing(), changes, context())).toEqual(
      refused('listing', 'The changes must be an object.'),
    )
  })

  it('keeps the screenshots when something else changes', () => {
    const shots = [{ ref: 'listings/shot-1.png', alt: 'The notes list' }]
    const result = accepted(
      updateListing(listing({ screenshots: shots }), { name: 'New name' }, context()),
    )

    expect(result.listing.screenshots).toEqual(shots)
  })

  it('names a single field that can not be changed', () => {
    expect(fieldsOf(updateListing(listing(), { slug: 'other-notes' }, context()))).toEqual(['slug'])
    expect(
      problemsOf(updateListing(listing(), { slug: 'other-notes' }, context()))[0]?.message,
    ).toMatch(/^slug can't be changed here\./)
  })

  it('refuses an empty change, and a detail given as undefined, which would wipe it', () => {
    expect(updateListing(listing(), {}, context())).toEqual(
      refused('listing', 'There is nothing to change.'),
    )
    expect(updateListing(listing(), { docsUrl: undefined, name: 'New name' }, context())).toEqual(
      refused(
        'docsUrl',
        'docsUrl has no value. Leave it out to keep it, or give null to take it away.',
      ),
    )
  })

  it('uses what it checked: a hidden or changing value cannot wipe a detail', () => {
    const hidden = { name: 'Good Name' }
    Object.defineProperty(hidden, 'docsUrl', { value: undefined, enumerable: false })
    expect(accepted(updateListing(listing(), hidden, context())).listing.docsUrl).toBe(
      listing().docsUrl,
    )

    let reads = 0
    const shifty = {
      get docsUrl() {
        reads++
        return reads === 1 ? 'https://docs.acme-labs.dev/v2' : undefined
      },
    }
    expect(accepted(updateListing(listing(), shifty, context())).listing.docsUrl).toBe(
      'https://docs.acme-labs.dev/v2',
    )
    expect(reads).toBe(1)
  })

  it('refuses a listing of another publisher, and a person who may not publish', () => {
    expect(updateListing(listing({ orgId: OTHER_ORG }), { name: 'New name' }, context())).toEqual(
      refused('listing', 'This listing belongs to another publisher.'),
    )
    expect(
      updateListing(
        listing(),
        { name: 'New name' },
        context({ actor: actor({ role: 'approver' }) }),
      ),
    ).toEqual(refused('actor', 'Only an owner or a member of the publisher can do this.'))
  })

  it('refuses changes that are not a plain object, such as one with its own prototype', () => {
    const changes = Object.create({ description: 'inherited and long enough to count' }) as object
    expect(updateListing(listing(), changes, context())).toEqual(
      refused('listing', 'The changes must be an object.'),
    )
  })
})

describe('versionHistory', () => {
  it('lists the versions newest first, with their status and whether one can be submitted', () => {
    const versions = [
      stored('1.0.0', 'certified'),
      stored('1.10.0', 'draft'),
      stored('1.2.0', 'rejected'),
      stored('0.9.0', 'draft'),
      stored('1.9.0', 'submitted'),
    ]

    expect(accepted(versionHistory(listing(), versions, context()))).toEqual([
      { id: 'ver_1.10.0', version: '1.10.0', status: 'draft', canSubmit: true },
      { id: 'ver_1.9.0', version: '1.9.0', status: 'submitted', canSubmit: false },
      { id: 'ver_1.2.0', version: '1.2.0', status: 'rejected', canSubmit: false },
      { id: 'ver_1.0.0', version: '1.0.0', status: 'certified', canSubmit: false },
      // A draft left below submitted versions can't be submitted.
      { id: 'ver_0.9.0', version: '0.9.0', status: 'draft', canSubmit: false },
    ])
  })

  it('says the same as submitVersion about which drafts can go', () => {
    const versions = [
      stored('1.0.0', 'draft'),
      stored('2.0.0', 'draft'),
      stored('1.5.0', 'in_review'),
    ]
    for (const entry of accepted(versionHistory(listing(), versions, context()))) {
      if (entry.status !== 'draft') continue
      expect(submitVersion(listing(), entry.id, versions, context()).ok).toBe(entry.canSubmit)
    }
  })

  it('does not offer a draft that submitVersion would refuse for other reasons', () => {
    const broken = stored('2.0.0', 'draft', { manifest: null })
    const good = stored('1.0.0', 'draft')

    expect(
      accepted(versionHistory(listing(), [good, broken], context())).map((v) => v.canSubmit),
    ).toEqual([false, true])
    // A listing without a description: nothing can be submitted yet.
    expect(
      accepted(versionHistory(listing({ description: null }), [good], context()))[0]?.canSubmit,
    ).toBe(false)
  })

  it('is empty for a listing with no versions yet', () => {
    expect(accepted(versionHistory(listing(), [], context()))).toEqual([])
  })

  it('does not change the list it was given', () => {
    const versions = Object.freeze([stored('1.0.0'), stored('2.0.0')]) as unknown as StoredVersion[]
    expect(accepted(versionHistory(listing(), versions, context())).map((v) => v.version)).toEqual([
      '2.0.0',
      '1.0.0',
    ])
    expect(versions.map((v) => v.version)).toEqual(['1.0.0', '2.0.0'])
  })

  it('is only for a member of the publisher that owns the listing', () => {
    expect(versionHistory(listing({ orgId: OTHER_ORG }), [], context())).toEqual(
      refused('listing', 'This listing belongs to another publisher.'),
    )
    expect(versionHistory(listing(), [], context({ actor: actor({ role: 'finance' }) }))).toEqual(
      refused('actor', 'Only an owner or a member of the publisher can do this.'),
    )
  })

  it('refuses saved versions that do not read, rather than showing part of them', () => {
    for (const versions of [
      [stored('1.0.0'), stored('1.0.0', 'certified', { id: 'ver_b' })],
      [stored('1.0.0', 'approved' as never)],
      null as never,
    ]) {
      expect(versionHistory(listing(), versions, context())).toEqual(
        refused('version', 'The saved versions of this listing could not be read.'),
      )
    }
  })
})
