package com.example.trips.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

enum class ButtonVariant { Primary, Secondary }

enum class ButtonSize { Medium, Small }

/** The app's button: a filled primary action or an outlined secondary one, in two heights. */
@Composable
fun AppButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    variant: ButtonVariant = ButtonVariant.Primary,
    size: ButtonSize = ButtonSize.Medium,
    enabled: Boolean = true,
    loading: Boolean = false,
) {
    val height = if (size == ButtonSize.Small) 36.dp else 48.dp
    val shape = RoundedCornerShape(12.dp)
    val label: @Composable () -> Unit = {
        Box(contentAlignment = Alignment.Center) {
            if (loading) CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
            else Text(text)
        }
    }
    when (variant) {
        ButtonVariant.Primary ->
            Button(
                onClick = onClick,
                modifier = modifier.height(height),
                enabled = enabled && !loading,
                shape = shape,
                colors = ButtonDefaults.buttonColors(containerColor = TripsColors.Primary, contentColor = TripsColors.OnPrimary),
            ) { label() }
        ButtonVariant.Secondary ->
            OutlinedButton(
                onClick = onClick,
                modifier = modifier.height(height),
                enabled = enabled && !loading,
                shape = shape,
                colors = ButtonDefaults.outlinedButtonColors(contentColor = TripsColors.Primary),
            ) { label() }
    }
}
