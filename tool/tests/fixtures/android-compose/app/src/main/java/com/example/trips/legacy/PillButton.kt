package com.example.trips.legacy

import android.content.Context
import android.util.AttributeSet
import com.example.trips.R
import com.google.android.material.button.MaterialButton

/** The rounded button of the screens still built with views. */
class PillButton @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = com.google.android.material.R.attr.materialButtonStyle,
) : MaterialButton(context, attrs, defStyleAttr) {
    init {
        cornerRadius = resources.getDimensionPixelSize(R.dimen.pill_corner_radius)
        setAllCaps(false)
        minHeight = resources.getDimensionPixelSize(R.dimen.pill_min_height)
    }
}
