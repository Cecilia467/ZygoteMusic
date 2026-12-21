import { ScrollView, View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { useMusicExistsList, useMyList } from '@/store/list/hook'
import { useWindowSize } from '@/utils/hooks'
import { scaleSizeW } from '@/utils/pixelRatio'
import { toast } from '@/utils/tools'
import CreateUserList from './CreateUserList'

interface ListProps {
  musicInfo?: LX.Music.MusicInfo
  excludeId?: string
  onPress: (listInfo: LX.List.MyListInfo) => void
}

interface ItemProps {
  list: LX.List.MyListInfo
  onPress: ListProps['onPress']
}

function PlaylistButton({ list, onPress, exists = false }: ItemProps & { exists?: boolean }) {
  const handlePress = () => {
    if (exists) toast(global.i18n.t('list_add_tip_exists'))
    else onPress(list)
  }
  return (
    <Button variant="outline" size="sm" onPress={handlePress}>
      <Text numberOfLines={1} className={exists ? 'shrink opacity-40' : 'shrink'}>{list.name}</Text>
    </Button>
  )
}

// 多选只排除来源歌单，不对每个目标歌单执行单曲查重。
function SingleSongTarget({ musicInfo, ...props }: ItemProps & { musicInfo: LX.Music.MusicInfo }) {
  const exists = useMusicExistsList(props.list, musicInfo)
  return <PlaylistButton {...props} exists={exists} />
}

export default function List({ musicInfo, excludeId, onPress }: ListProps) {
  const { width } = useWindowSize()
  const lists = useMyList().filter(list => list.id !== excludeId)
  const columns = Math.max(1, Math.min(10, Math.floor((width * 0.9 - 16) / scaleSizeW(150))))
  const cellWidth = `${100 / columns}%` as const

  return (
    <ScrollView overScrollMode="never" bounces={false} style={{ flexGrow: 0 }}>
      <View className="flex-row flex-wrap px-2 pb-2" onStartShouldSetResponder={() => true}>
        {lists.map(list => (
          <View key={list.id} className="p-1" style={{ width: cellWidth }}>
            {musicInfo
              ? <SingleSongTarget list={list} musicInfo={musicInfo} onPress={onPress} />
              : <PlaylistButton list={list} onPress={onPress} />}
          </View>
        ))}
        <View className="p-1" style={{ width: cellWidth }}>
          <CreateUserList />
        </View>
      </View>
    </ScrollView>
  )
}
