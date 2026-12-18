import { PreviewPage, parseState } from '../../../shells/preview'

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

export default async function Page({ searchParams }: Props) {
  const { state } = await searchParams
  return <PreviewPage kind="client" slug={null} state={parseState(state)} />
}
