 = [IO.File]::ReadAllText('packages/desktop/src/renderer/pages/conversation/platforms/aionrs/useAionrsMessage.ts')
 =  -split \ ?
\
[15] = 'import { updateStreamProcessingConversationRuntimeView, getConversationRuntimeViewSnapshot } from \@/renderer/pages/conversation/runtime/conversationRuntimeViewStore\;'
 =  -join \
\
[IO.File]::WriteAllText('packages/desktop/src/renderer/pages/conversation/platforms/aionrs/useAionrsMessage.ts', , [Text.Encoding]::UTF8)
Write-Host 'Done'
