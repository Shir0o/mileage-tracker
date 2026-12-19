@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.shir0o.mileagetracker.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.companion.AssociationInfo
import android.companion.AssociationRequest
import android.companion.BluetoothDeviceFilter
import android.companion.CompanionDeviceManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.content.PackageManagerCompat
import androidx.core.content.UnusedAppRestrictionsConstants
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.shir0o.mileagetracker.capture.DevicePresenceRegistrar
import com.shir0o.mileagetracker.capture.TripForegroundService
import com.shir0o.mileagetracker.capture.TripState
import com.shir0o.mileagetracker.data.DiagnosticEventEntity
import com.shir0o.mileagetracker.data.PairedVehicleEntity
import com.shir0o.mileagetracker.mileageApp
import com.shir0o.mileagetracker.sync.WorkScheduler
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class DiagnosticsActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(colorScheme = AppColorScheme) {
                DiagnosticsScreen()
            }
        }
    }
}

private val AppColorScheme = lightColorScheme(
    primary = Color(0xFF8C4A00),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFFFDCC0),
    onPrimaryContainer = Color(0xFF2D1600),
    secondary = Color(0xFF5C5B57),
    background = Color(0xFFFDF8F3),
    onBackground = Color(0xFF201A17),
    surface = Color(0xFFFFFBF7),
    onSurface = Color(0xFF201A17),
    surfaceVariant = Color(0xFFF2E7DC),
    onSurfaceVariant = Color(0xFF51443A),
    error = Color(0xFFB3261E),
)

private data class PairingCandidate(
    val macAddress: String,
    val associationId: Int,
    val suggestedName: String,
)

private data class BondedDevice(
    val macAddress: String,
    val displayName: String,
)

private data class PermissionSnapshot(
    val fineLocation: Boolean,
    val backgroundLocation: Boolean,
    val activityRecognition: Boolean,
    val bluetoothConnect: Boolean,
    val notifications: Boolean,
    val batteryOptimized: Boolean,
) {
    val coreReady: Boolean
        get() = fineLocation && backgroundLocation && activityRecognition &&
            bluetoothConnect && notifications && !batteryOptimized

    companion object {
        fun read(context: Context): PermissionSnapshot {
            fun granted(permission: String): Boolean =
                ContextCompat.checkSelfPermission(context, permission) ==
                    PackageManager.PERMISSION_GRANTED

            val power = context.getSystemService(PowerManager::class.java)
            val ignoringBattery = runCatching {
                power?.isIgnoringBatteryOptimizations(context.packageName) == true
            }.getOrDefault(false)
            return PermissionSnapshot(
                fineLocation = granted(Manifest.permission.ACCESS_FINE_LOCATION),
                backgroundLocation = granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION),
                activityRecognition = granted(Manifest.permission.ACTIVITY_RECOGNITION),
                bluetoothConnect = granted(Manifest.permission.BLUETOOTH_CONNECT),
                notifications = granted(Manifest.permission.POST_NOTIFICATIONS),
                batteryOptimized = !ignoringBattery,
            )
        }
    }
}

@Composable
private fun DiagnosticsScreen() {
    val context = LocalContext.current
    val app = context.mileageApp()
    val scope = rememberCoroutineScope()
    val lifecycleOwner = LocalLifecycleOwner.current
    val uriHandler = LocalUriHandler.current

    val vehicles by app.database.pairedVehicleDao()
        .observeAll()
        .collectAsStateWithLifecycle(initialValue = emptyList<PairedVehicleEntity>())
    val events by app.database.diagnosticEventDao()
        .observeRecent()
        .collectAsStateWithLifecycle(initialValue = emptyList<DiagnosticEventEntity>())
    val pendingUploads by app.database.tripDao()
        .observePendingCount()
        .collectAsStateWithLifecycle(initialValue = 0)
    val live by TripForegroundService.liveState.collectAsStateWithLifecycle()

    var permissions by remember { mutableStateOf(PermissionSnapshot.read(context)) }
    var refreshTick by remember { mutableIntStateOf(0) }
    var hibernationStatus by remember { mutableStateOf<Int?>(null) }

    var backendUrl by remember { mutableStateOf("") }
    var ingestToken by remember { mutableStateOf("") }
    var configPresent by remember { mutableStateOf(false) }
    var namingCandidate by remember { mutableStateOf<PairingCandidate?>(null) }
    var pairingTarget by remember { mutableStateOf<BondedDevice?>(null) }
    var showDevicePicker by remember { mutableStateOf(false) }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) {
        permissions = PermissionSnapshot.read(context)
        refreshTick += 1
    }

    val backgroundLocationLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) {
        permissions = PermissionSnapshot.read(context)
        refreshTick += 1
    }

    val pairingLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartIntentSenderForResult(),
    ) { result ->
        val target = pairingTarget
        pairingTarget = null
        if (result.resultCode != Activity.RESULT_OK) {
            Toast.makeText(context, "Pairing cancelled", Toast.LENGTH_SHORT).show()
            return@rememberLauncherForActivityResult
        }
        val data = result.data
        val info = data?.getParcelableExtra(
            CompanionDeviceManager.EXTRA_ASSOCIATION,
            AssociationInfo::class.java,
        )
        val device = data?.getParcelableExtra(
            CompanionDeviceManager.EXTRA_DEVICE,
            BluetoothDevice::class.java,
        )
        val canReadBluetooth = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.BLUETOOTH_CONNECT,
        ) == PackageManager.PERMISSION_GRANTED
        val deviceAddress = if (canReadBluetooth) device?.address else null
        val mac = info?.deviceMacAddress?.toString()
            ?: deviceAddress
            ?: target?.macAddress
        val associationId = info?.id ?: mac?.let { findAssociationId(context, it) }
        if (mac == null || associationId == null) {
            Toast.makeText(context, "Could not read the paired device", Toast.LENGTH_LONG).show()
            return@rememberLauncherForActivityResult
        }
        namingCandidate = PairingCandidate(
            macAddress = mac,
            associationId = associationId,
            suggestedName = info?.displayName?.toString()?.takeIf { it.isNotBlank() }
                ?: (if (canReadBluetooth) device?.name else null)?.takeIf { it.isNotBlank() }
                ?: target?.displayName
                ?: "Car",
        )
    }

    LaunchedEffect(Unit) {
        app.tokenStore.config()?.let { config ->
            backendUrl = config.backendUrl
            ingestToken = config.ingestToken
            configPresent = true
        }
    }

    LaunchedEffect(refreshTick) {
        hibernationStatus = withContext(Dispatchers.IO) {
            runCatching {
                PackageManagerCompat.getUnusedAppRestrictionsStatus(context)
                    .get(2, TimeUnit.SECONDS)
            }.getOrNull()
        }
    }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                permissions = PermissionSnapshot.read(context)
                refreshTick += 1
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    val hibernationBlocked = hibernationStatus == UnusedAppRestrictionsConstants.API_30 ||
        hibernationStatus == UnusedAppRestrictionsConstants.API_30_BACKPORT ||
        hibernationStatus == UnusedAppRestrictionsConstants.API_31

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Mileage Tracker") },
                actions = {
                    TextButton(onClick = {
                        permissions = PermissionSnapshot.read(context)
                        refreshTick += 1
                    }) {
                        Text("Refresh")
                    }
                },
            )
        },
    ) { padding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                SectionCard(
                    title = "Setup",
                    subtitle = if (permissions.coreReady && !hibernationBlocked) {
                        "Background capture is fully provisioned."
                    } else {
                        "Grant every item so Android cannot silently stop capture."
                    },
                ) {
                    ChecklistRow(
                        label = "Precise location",
                        ok = permissions.fineLocation,
                    )
                    ChecklistRow(
                        label = "Background location (\"Allow all the time\")",
                        ok = permissions.backgroundLocation,
                    )
                    ChecklistRow(
                        label = "Physical activity / vehicle detection",
                        ok = permissions.activityRecognition,
                    )
                    ChecklistRow(
                        label = "Nearby devices (Bluetooth)",
                        ok = permissions.bluetoothConnect,
                    )
                    ChecklistRow(
                        label = "Notifications",
                        ok = permissions.notifications,
                    )
                    ChecklistRow(
                        label = "Battery optimization disabled",
                        ok = !permissions.batteryOptimized,
                    )
                    ChecklistRow(
                        label = "No hibernation / auto-revoke",
                        ok = !hibernationBlocked,
                        detail = when (hibernationStatus) {
                            null -> "Checking..."
                            UnusedAppRestrictionsConstants.DISABLED -> "Restrictions disabled"
                            UnusedAppRestrictionsConstants.FEATURE_NOT_AVAILABLE -> "Not available"
                            UnusedAppRestrictionsConstants.ERROR -> "Could not determine"
                            else -> "Hibernation restrictions are active"
                        },
                    )
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = {
                            permissionLauncher.launch(
                                arrayOf(
                                    Manifest.permission.ACCESS_FINE_LOCATION,
                                    Manifest.permission.ACCESS_COARSE_LOCATION,
                                    Manifest.permission.ACTIVITY_RECOGNITION,
                                    Manifest.permission.BLUETOOTH_CONNECT,
                                    Manifest.permission.POST_NOTIFICATIONS,
                                ),
                            )
                        }) {
                            Text("Grant permissions")
                        }
                        OutlinedButton(onClick = {
                            backgroundLocationLauncher.launch(
                                Manifest.permission.ACCESS_BACKGROUND_LOCATION,
                            )
                        }) {
                            Text("Background location")
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = {
                            runCatching {
                                context.startActivity(
                                    Intent(
                                        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                        Uri.parse("package:${context.packageName}"),
                                    ),
                                )
                            }.onFailure { showToast(context, "No battery settings activity") }
                        }) {
                            Text("Battery exemption")
                        }
                        OutlinedButton(onClick = {
                            openAppInfo(context)
                        }) {
                            Text("App info")
                        }
                    }
                }
            }

            item {
                SectionCard(
                    title = "Privacy & notice at collection",
                    subtitle = "What Mileage Tracker records and where it goes",
                ) {
                    Text(
                        PrivacyPolicy.NOTICE_AT_COLLECTION,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(8.dp))
                    TextButton(onClick = {
                        runCatching { uriHandler.openUri(PrivacyPolicy.URL) }
                            .onFailure { showToast(context, "Could not open the privacy policy") }
                    }) {
                        Text("Privacy Policy")
                    }
                }
            }

            item {
                SectionCard(
                    title = "Paired cars",
                    subtitle = "Capture starts only when one of these Bluetooth head units connects.",
                ) {
                    if (vehicles.isEmpty()) {
                        Text(
                            "No cars paired yet.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    vehicles.forEach { vehicle ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(vehicle.vehicleName, fontWeight = FontWeight.Medium)
                                Text(
                                    vehicle.macAddress,
                                    style = MaterialTheme.typography.bodySmall,
                                    fontFamily = FontFamily.Monospace,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            TextButton(onClick = {
                                scope.launch {
                                    runCatching {
                                        context.getSystemService(CompanionDeviceManager::class.java)
                                            ?.disassociate(vehicle.macAddress)
                                    }
                                    app.database.pairedVehicleDao().delete(vehicle.macAddress)
                                    app.diagnostics(
                                        "pairing",
                                        "Removed vehicle ${vehicle.vehicleName}",
                                    )
                                }
                            }) {
                                Text("Remove")
                            }
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    Button(onClick = { showDevicePicker = true }) {
                        Text("Pair car Bluetooth")
                    }
                }
            }

            item {
                SectionCard(
                    title = "Backend",
                    subtitle = if (configPresent) {
                        "Stored securely in DataStore with an Android Keystore key."
                    } else {
                        "Add the Worker URL and the scoped ingest token."
                    },
                ) {
                    OutlinedTextField(
                        value = backendUrl,
                        onValueChange = { backendUrl = it },
                        label = { Text("Backend URL") },
                        placeholder = { Text("https://mileage.example.workers.dev") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(
                        value = ingestToken,
                        onValueChange = { ingestToken = it },
                        label = { Text("Ingest token") },
                        singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = {
                            val url = backendUrl.trim()
                            when {
                                !url.startsWith("https://") -> {
                                    showToast(context, "URL must start with https://")
                                }
                                ingestToken.isBlank() -> {
                                    showToast(context, "Ingest token is required")
                                }
                                else -> scope.launch {
                                    app.tokenStore.saveBackend(url, ingestToken)
                                    configPresent = true
                                    app.diagnostics("settings", "Backend configuration saved")
                                    showToast(context, "Backend configuration saved")
                                }
                            }
                        }) {
                            Text("Save")
                        }
                        OutlinedButton(onClick = {
                            scope.launch {
                                app.tokenStore.clear()
                                backendUrl = ""
                                ingestToken = ""
                                configPresent = false
                                app.diagnostics("settings", "Backend configuration cleared")
                            }
                        }) {
                            Text("Clear")
                        }
                    }
                }
            }

            item {
                SectionCard(
                    title = "Live capture",
                    subtitle = "Pending uploads: $pendingUploads",
                ) {
                    CaptureStatus(live.state, live.vehicleName, live.distanceMiles, live.acceptedFixes)
                    if (live.state == TripState.GRACE_PAUSE) {
                        Text(
                            "Grace window remaining: ${live.graceRemainingMs / 1000}s",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    live.tripId?.let { tripId ->
                        Text(
                            "Trip $tripId",
                            style = MaterialTheme.typography.bodySmall,
                            fontFamily = FontFamily.Monospace,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            enabled = live.state != TripState.IDLE,
                            onClick = {
                                runCatching {
                                    ContextCompat.startForegroundService(
                                        context,
                                        TripForegroundService.commandIntent(
                                            context,
                                            TripForegroundService.ACTION_FINALIZE,
                                        ),
                                    )
                                }.onFailure {
                                    showToast(context, "Could not finalize the trip")
                                }
                            },
                        ) {
                            Text("Finalize trip")
                        }
                        Button(onClick = {
                            WorkScheduler.syncAll(context)
                            showToast(context, "Sync queued")
                        }) {
                            Text("Sync now")
                        }
                    }
                }
            }

            item {
                Text(
                    "Diagnostic events (last ${DiagnosticEventEntity.MAX_ROWS})",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(top = 8.dp),
                )
            }

            if (events.isEmpty()) {
                item {
                    Text(
                        "No events recorded yet.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            } else {
                items(events, key = { it.id }) { event ->
                    DiagnosticEventRow(event)
                }
            }
        }
    }

    namingCandidate?.let { candidate ->
        NameVehicleDialog(
            candidate = candidate,
            onDismiss = { namingCandidate = null },
            onSave = { name ->
                scope.launch {
                    val trimmed = name.trim().ifBlank { "Car" }
                    app.database.pairedVehicleDao().upsert(
                        PairedVehicleEntity(
                            macAddress = candidate.macAddress,
                            vehicleName = trimmed,
                            associationId = candidate.associationId,
                            createdAtMs = System.currentTimeMillis(),
                        ),
                    )
                    val observing = DevicePresenceRegistrar.observe(context, candidate.associationId)
                    app.diagnostics(
                        "pairing",
                        "Paired vehicle as $trimmed; presence observing=$observing",
                    )
                    namingCandidate = null
                    showToast(context, "$trimmed paired")
                }
            },
        )
    }

    if (showDevicePicker) {
        val bluetoothEnabled = context.getSystemService(BluetoothManager::class.java)
            ?.adapter
            ?.isEnabled == true
        val pairedMacs = remember(vehicles) { vehicles.map { it.macAddress }.toSet() }
        val devices = remember(showDevicePicker, bluetoothEnabled, pairedMacs) {
            bondedBluetoothDevices(context).filterNot { it.macAddress in pairedMacs }
        }
        PickBondedDeviceDialog(
            devices = devices,
            bluetoothEnabled = bluetoothEnabled,
            onDismiss = { showDevicePicker = false },
            onSelect = { device ->
                showDevicePicker = false
                val existingAssociation = findAssociationId(context, device.macAddress)
                if (existingAssociation != null) {
                    namingCandidate = PairingCandidate(
                        macAddress = device.macAddress,
                        associationId = existingAssociation,
                        suggestedName = device.displayName,
                    )
                } else {
                    pairingTarget = device
                    requestPairing(context, pairingLauncher, device.macAddress)
                }
            },
            onScan = {
                showDevicePicker = false
                pairingTarget = null
                requestPairing(context, pairingLauncher)
            },
        )
    }
}

@Composable
private fun SectionCard(
    title: String,
    subtitle: String,
    content: @Composable ColumnScope.() -> Unit,
) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(4.dp))
            Text(
                subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(12.dp))
            content()
        }
    }
}

@Composable
private fun ChecklistRow(
    label: String,
    ok: Boolean,
    detail: String? = null,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = if (ok) "✓" else "✕",
            color = if (ok) Color(0xFF2E7D32) else MaterialTheme.colorScheme.error,
            fontWeight = FontWeight.Bold,
            fontSize = 16.sp,
            modifier = Modifier.width(24.dp),
        )
        Column(modifier = Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.bodyMedium)
            if (detail != null) {
                Text(
                    detail,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
private fun CaptureStatus(
    state: TripState,
    vehicleName: String?,
    distanceMiles: Double,
    acceptedFixes: Int,
) {
    val (label, color) = when (state) {
        TripState.RECORDING -> "RECORDING" to Color(0xFF2E7D32)
        TripState.GRACE_PAUSE -> "GRACE PAUSE" to Color(0xFFEF6C00)
        TripState.FINALIZED -> "FINALIZED" to Color(0xFF1565C0)
        TripState.IDLE -> "IDLE" to MaterialTheme.colorScheme.onSurfaceVariant
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            text = label,
            fontWeight = FontWeight.Bold,
            color = color,
            fontFamily = FontFamily.Monospace,
        )
        Spacer(Modifier.width(12.dp))
        Text(
            String.format(
                Locale.US,
                "%.2f mi • %d fixes%s",
                distanceMiles,
                acceptedFixes,
                vehicleName?.let { " • $it" }.orEmpty(),
            ),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun DiagnosticEventRow(event: DiagnosticEventEntity) {
    val color = when (event.level) {
        DiagnosticEventEntity.LEVEL_ERROR -> MaterialTheme.colorScheme.error
        DiagnosticEventEntity.LEVEL_WARN -> Color(0xFFB26A00)
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }
    SelectionContainer {
        Column(modifier = Modifier.fillMaxWidth()) {
            Text(
                text = "${formatTime(event.createdAtMs)}  ${event.level.uppercase(Locale.US)}  ${event.tag}",
                fontFamily = FontFamily.Monospace,
                fontSize = 11.sp,
                color = color,
            )
            Text(
                text = event.message,
                fontFamily = FontFamily.Monospace,
                fontSize = 12.sp,
            )
            HorizontalDivider(
                modifier = Modifier.padding(top = 6.dp),
                color = MaterialTheme.colorScheme.surfaceVariant,
            )
        }
    }
}

@Composable
private fun NameVehicleDialog(
    candidate: PairingCandidate,
    onDismiss: () -> Unit,
    onSave: (String) -> Unit,
) {
    var name by remember(candidate) { mutableStateOf(candidate.suggestedName) }
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Name this car") },
        text = {
            Column {
                Text(
                    candidate.macAddress,
                    fontFamily = FontFamily.Monospace,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("Vehicle name") },
                    singleLine = true,
                )
            }
        },
        confirmButton = {
            TextButton(onClick = { onSave(name) }) { Text("Save") }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        },
    )
}

@Composable
private fun PickBondedDeviceDialog(
    devices: List<BondedDevice>,
    bluetoothEnabled: Boolean,
    onDismiss: () -> Unit,
    onSelect: (BondedDevice) -> Unit,
    onScan: () -> Unit,
) {
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Choose a paired car") },
        text = {
            Column(
                modifier = Modifier
                    .heightIn(max = 360.dp)
                    .verticalScroll(rememberScrollState()),
            ) {
                Text(
                    "Pick the car head unit already paired in Bluetooth settings.",
                    style = MaterialTheme.typography.bodyMedium,
                )
                Spacer(Modifier.height(8.dp))
                if (!bluetoothEnabled) {
                    Text(
                        "Bluetooth is off. Turn it on, reopen this dialog, or scan instead.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                    Spacer(Modifier.height(8.dp))
                }
                if (devices.isEmpty() && bluetoothEnabled) {
                    Text(
                        "No other paired devices found. Grant the Nearby devices permission, " +
                            "pair the car in system Bluetooth settings, or scan for nearby devices.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                devices.forEach { device ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(device.displayName, fontWeight = FontWeight.Medium)
                            Text(
                                device.macAddress,
                                style = MaterialTheme.typography.bodySmall,
                                fontFamily = FontFamily.Monospace,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        TextButton(onClick = { onSelect(device) }) {
                            Text("Select")
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
                TextButton(onClick = onScan) {
                    Text("Scan for nearby devices instead")
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        },
    )
}

// BLUETOOTH_CONNECT is checked first and SecurityException is handled.
@SuppressLint("MissingPermission")
private fun bondedBluetoothDevices(context: Context): List<BondedDevice> {
    if (ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.BLUETOOTH_CONNECT,
        ) != PackageManager.PERMISSION_GRANTED
    ) {
        return emptyList()
    }
    val adapter = context.getSystemService(BluetoothManager::class.java)?.adapter ?: return emptyList()
    if (!adapter.isEnabled) return emptyList()
    return try {
        adapter.bondedDevices.orEmpty()
            .map { device ->
                BondedDevice(
                    macAddress = device.address,
                    displayName = device.name?.takeIf { it.isNotBlank() } ?: device.address,
                )
            }
            .sortedBy { it.displayName.lowercase(Locale.US) }
    } catch (_: SecurityException) {
        emptyList()
    }
}

// Reading the MAC requires BLUETOOTH_CONNECT; SecurityException is handled.
@SuppressLint("MissingPermission")
private fun findAssociationId(context: Context, macAddress: String): Int? {
    val cdm = context.getSystemService(CompanionDeviceManager::class.java) ?: return null
    return try {
        cdm.myAssociations.firstOrNull { it.deviceMacAddress?.toString() == macAddress }?.id
    } catch (_: SecurityException) {
        null
    }
}

private fun requestPairing(
    context: Context,
    launcher: androidx.activity.result.ActivityResultLauncher<IntentSenderRequest>,
    targetMac: String? = null,
) {
    val cdm = context.getSystemService(CompanionDeviceManager::class.java)
    if (cdm == null) {
        showToast(context, "Companion Device Manager is unavailable")
        return
    }
    val filter = targetMac?.let {
        BluetoothDeviceFilter.Builder().setAddress(it).build()
    } ?: BluetoothDeviceFilter.Builder().build()
    val request = AssociationRequest.Builder()
        .addDeviceFilter(filter)
        .setSingleDevice(targetMac != null)
        .build()
    val callback = object : CompanionDeviceManager.Callback() {
        override fun onAssociationPending(intentSender: android.content.IntentSender) {
            launcher.launch(IntentSenderRequest.Builder(intentSender).build())
        }

        override fun onDeviceFound(chooserLauncher: android.content.IntentSender) {
            launcher.launch(IntentSenderRequest.Builder(chooserLauncher).build())
        }

        override fun onFailure(error: CharSequence?) {
            showToast(context, "Pairing failed: ${error ?: "unknown error"}")
        }
    }
    runCatching {
        cdm.associate(request, ContextCompat.getMainExecutor(context), callback)
    }.onFailure { error ->
        showToast(context, "Pairing failed: ${error.message}")
    }
}

private fun openAppInfo(context: Context) {
    val intent = Intent(
        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
        Uri.parse("package:${context.packageName}"),
    )
    runCatching { context.startActivity(intent) }
        .onFailure { showToast(context, "Could not open app settings") }
}

private fun showToast(context: Context, message: String) {
    Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
}

private fun formatTime(epochMillis: Long): String = Instant.ofEpochMilli(epochMillis)
    .atZone(ZoneId.systemDefault())
    .format(DateTimeFormatter.ofPattern("MM-dd HH:mm:ss"))
