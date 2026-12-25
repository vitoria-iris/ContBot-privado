import { type Board, openBoards } from "@contobot/client";
import { useTranslation } from "react-i18next";
import { FlatList, Text, View } from "react-native";

export function BoardsScreen({ boards }: { boards: Board[] }) {
  const { t } = useTranslation();
  return (
    <FlatList
      data={openBoards(boards)}
      ListHeaderComponent={<Text>{t("mobile.boards.title")}</Text>}
      renderItem={({ item }) => (
        <View>
          <Text>{item.name}</Text>
          <Text>{item.cardCount}</Text>
        </View>
      )}
    />
  );
}
