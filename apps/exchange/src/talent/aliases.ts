import type { BadgeId, SkillId, TrackId } from './types'

// Extra ways to say a skill, badge or track, besides its label.
export const SKILL_ALIASES: Partial<Record<SkillId, string[]>> = {
  react: ['react.js', 'reactjs'],
  'react-native': ['reactnative'],
  typescript: ['type script'],
  nodejs: ['node', 'nodejs'],
  nextjs: ['nextjs', 'next js'],
  postgresql: ['postgres'],
  'llm-agents': ['llm', 'llms', 'llm agent', 'ai agents', 'ai agent'],
  rag: ['retrieval augmented generation'],
  'vector-search': ['vector', 'vector database', 'vector databases'],
  evals: ['eval', 'evaluation', 'evaluations'],
  'data-pipelines': ['data pipeline', 'etl'],
  aws: ['amazon web services'],
  kubernetes: ['k8s'],
  'ci-cd': ['ci cd', 'cicd'],
}
export const BADGE_ALIASES: Partial<Record<BadgeId, string[]>> = {
  'claude-code': ['claude'],
  'mcp-author': ['mcp server', 'mcp servers', 'mcp'],
  'vercel-ai-sdk': ['ai sdk', 'vercel'],
}
export const TRACK_ALIASES: Record<TrackId, string[]> = {
  'full-stack': [
    'full stack', 'fullstack', 'full stacks', 'fullstacks',
    'frontend', 'front end', 'backend', 'back end',
  ],
  agent: ['agent', 'agents', 'agent engineer', 'agent engineers', 'agentic', 'ai', 'ai engineer', 'ai engineers'],
  retrieval: ['retrieval'],
  data: ['data engineer', 'data engineers'],
  platform: ['platform engineering', 'platform engineer', 'platform engineers', 'devops', 'dev ops'],
  qa: ['qa', 'qas', 'test automation', 'quality assurance', 'tester', 'testers', 'testing'],
  mobile: ['mobile', 'ios', 'android'],
}
