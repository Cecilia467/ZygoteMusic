import { memo, useEffect, useState } from 'react'
import { Platform, ScrollView, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Text } from '@/components/ui/text'
import { useI18n } from '@/lang'
import { openUrl } from '@/utils/tools'
import appMetadata from '@/config/about.generated.json'
import { APP_NAME } from '@/config/appInfo'
import SubTitle from '../../components/SubTitle'
import { formatUwpPlatform, formatUwpVersion, loadAppInfo, type AppInfoLike } from './runtimeInfo'

const PROJECT_URL = 'https://github.com/Cecilia467/ZygoteMusic'
const UPSTREAM_URL = 'https://github.com/lyswhut/lx-music-mobile'
const APACHE_URL = 'https://www.apache.org/licenses/LICENSE-2.0'

const InfoRow = memo(({ label, value }: { label: string, value: string }) => (
  <View className="gap-0.5 py-1">
    <Text className="text-xs text-muted-foreground">{label}</Text>
    <Text selectable className="shrink">{value}</Text>
  </View>
))

const LinkButton = memo(({ label, url }: { label: string, url: string }) => (
  <Button
    variant="outline"
    size="auto"
    className="justify-start"
    accessibilityRole="link"
    accessibilityLabel={label}
    onPress={() => { void openUrl(url) }}
  >
    <Text className="shrink">{label}</Text>
  </Button>
))

type WebInfoState =
  | { status: 'loading' }
  | { status: 'ready', info: AppInfoLike }
  | { status: 'unavailable' }
  | { status: 'error' }

export default memo(() => {
  const t = useI18n()
  const [showLicense, setShowLicense] = useState(false)
  const isWeb = Platform.OS === 'web'
  const [webInfo, setWebInfo] = useState<WebInfoState>({ status: 'loading' })

  useEffect(() => {
    if (!isWeb) return
    let active = true
    void loadAppInfo().then(info => {
      if (!active) return
      setWebInfo(info ? { status: 'ready', info } : { status: 'unavailable' })
    }).catch(() => {
      if (active) setWebInfo({ status: 'error' })
    })
    return () => { active = false }
  }, [isWeb])

  let versionText: string
  let runtimePlatform: string
  if (Platform.OS === 'android') {
    // Android keeps the generated app metadata (versionName/versionCode).
    versionText = `${appMetadata.appVersion}${appMetadata.appVersionCode == null ? '' : ` (${appMetadata.appVersionCode})`}`
    runtimePlatform = `Android ${Platform.constants.Release} (API ${Platform.Version})`
  } else if (Platform.OS === 'ios') {
    versionText = `${appMetadata.appVersion}${appMetadata.appVersionCode == null ? '' : ` (${appMetadata.appVersionCode})`}`
    runtimePlatform = `${Platform.constants.systemName} ${Platform.Version}`
  } else if (webInfo.status === 'ready') {
    // Web/UWP: real package version + OS from the native shell (`app.info`),
    // never the Android metadata generated at build time.
    versionText = formatUwpVersion(webInfo.info) || t('about_version_unavailable')
    runtimePlatform = formatUwpPlatform(webInfo.info)
  } else if (webInfo.status === 'unavailable') {
    // Plain browser dev preview (no native bridge).
    versionText = appMetadata.packageVersion
    runtimePlatform = t('about_platform_web')
  } else if (webInfo.status === 'error') {
    versionText = t('about_version_unavailable')
    runtimePlatform = 'Windows (UWP)'
  } else {
    versionText = '…'
    runtimePlatform = '…'
  }

  return (
    <ScrollView overScrollMode="never" bounces={false} className="flex-1" contentContainerClassName="gap-3 p-4" contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View className="items-center gap-1 py-5">
        <Text variant="h1" className="text-3xl">{APP_NAME}</Text>
        <Text className="text-center text-muted-foreground">{t('about_author')}: 曦予</Text>
        <Text className="text-center">基于 LX Music Mobile 项目二次开发</Text>
        <Text className="text-center text-sm text-muted-foreground">{t('about_attribution')}</Text>
      </View>

      <SubTitle title={t('about_version_section')}>
        <InfoRow label={t('about_app_version')} value={versionText} />
        <InfoRow label={t('about_runtime_platform')} value={runtimePlatform} />
        <InfoRow label={t('about_react_native')} value={appMetadata.reactNativeVersion} />
      </SubTitle>

      <SubTitle title={t('about_links')}>
        <View className="gap-2">
          <LinkButton label={t('about_project_link')} url={PROJECT_URL} />
          <LinkButton label={t('about_upstream_link')} url={UPSTREAM_URL} />
          <LinkButton label={t('about_license_link')} url={APACHE_URL} />
        </View>
      </SubTitle>

      <SubTitle title={t('about_dependencies')}>
        <View className="gap-1">
          {appMetadata.dependencies.map(dependency => (
            <InfoRow
              key={dependency.name}
              label={dependency.name}
              value={dependency.commit == null ? dependency.version : `${dependency.version} · ${t('about_commit')} ${dependency.commit}`}
            />
          ))}
        </View>
      </SubTitle>

      <SubTitle title={t('about_license')}>
        <View className="gap-2">
          <Text className="text-sm text-muted-foreground">{t('about_license_summary')}</Text>
          <Button
            variant="outline"
            size="auto"
            className="self-start"
            accessibilityRole="button"
            accessibilityState={{ expanded: showLicense }}
            onPress={() => { setShowLicense(value => !value) }}
          >
            {showLicense ? t('about_license_hide') : t('about_license_show')}
          </Button>
          {showLicense && (
            <Card className="p-3">
              <Text selectable className="font-mono text-xs leading-4">{appMetadata.licenseText}</Text>
            </Card>
          )}
        </View>
      </SubTitle>
    </ScrollView>
  )
})

const styles = {
  content: { maxWidth: 760, width: '100%' as const, alignSelf: 'center' as const },
}
