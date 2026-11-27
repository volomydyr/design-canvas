import SwiftData
import SwiftUI

struct RootView: View {
  @Environment(OrderStore.self) private var store
  @Environment(AppRouter.self) private var router
  @Environment(\.modelContext) private var context
  @AppStorage("welcomeSeen") private var welcomeSeen = false

  var body: some View {
    @Bindable var router = router
    TabView(selection: $router.tab) {
      OrdersView()
        .tabItem { Label("Orders", systemImage: "bag") }
        .tag(AppRouter.Tab.orders)
      AccountView()
        .tabItem { Label("Account", systemImage: "person.crop.circle") }
        .tag(AppRouter.Tab.account)
    }
    .sheet(isPresented: Binding(get: { !welcomeSeen }, set: { shown in welcomeSeen = !shown })) {
      WelcomeSheet { welcomeSeen = true }
        .interactiveDismissDisabled()
    }
    .task {
      Profile.seedIfEmpty(context)
      await store.load()
    }
  }
}
