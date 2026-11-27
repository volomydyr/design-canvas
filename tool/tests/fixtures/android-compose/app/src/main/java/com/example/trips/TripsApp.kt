package com.example.trips

import androidx.compose.runtime.Composable
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import androidx.navigation.navDeepLink
import com.example.trips.screens.SettingsScreen
import com.example.trips.screens.TripDetailScreen
import com.example.trips.screens.TripsScreen

/** The app's three screens, and the link that opens one trip from outside the app (fixture://trips/<id>). */
@Composable
fun TripsApp(onOpenNotifications: () -> Unit) {
    val navController = rememberNavController()
    NavHost(navController = navController, startDestination = "trips") {
        composable("trips") {
            TripsScreen(
                onOpenTrip = { id -> navController.navigate("trips/$id") },
                onOpenSettings = { navController.navigate("settings") },
            )
        }
        composable(
            "trips/{id}",
            arguments = listOf(navArgument("id") { type = NavType.IntType }),
            deepLinks = listOf(navDeepLink { uriPattern = "fixture://trips/{id}" }),
        ) { entry ->
            TripDetailScreen(tripId = entry.arguments?.getInt("id") ?: 0)
        }
        composable("settings") {
            SettingsScreen(onOpenNotifications = onOpenNotifications)
        }
    }
}
