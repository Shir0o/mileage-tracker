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
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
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
import com.shir0o.mileagetracker.capture.CaptureUiState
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
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            MileageTheme {
                DiagnosticsScreen()
            }
        }
    }
}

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
    var configLoaded by remember { mutableStateOf(false) }
    var namingCandidate by remember { mutableStateOf<PairingCandidate?>(null) }
    var pairingTarget by remember { mutableStateOf<BondedDevice?>(null) }
    var showDevicePicker by remember { mutableStateOf(false) }
    var skippedSteps by remember { mutableStateOf(emptySet<SetupStepId>()) }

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
        configLoaded = true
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

    val steps = SetupPlan.steps(
        SetupFacts(
            fineLocation = permissions.fineLocation,
            backgroundLocation = permissions.backgroundLocation,
            activityRecognition = permissions.activityRecognition,
            bluetoothConnect = permissions.bluetoothConnect,
            notifications = permissions.notifications,
            batteryOptimized = permissions.batteryOptimized,
            hibernationBlocked = hibernationBlocked,
            hasCar = vehicles.isNotEmpty(),
            hasSyncServer = configPresent,
        ),
    )
    // Wait for the stored sync settings so a set-up phone never flashes the setup flow.
    val currentStep = if (configLoaded) SetupPlan.current(steps, skippedSteps) else null

    fun runStep(id: SetupStepId) {
        when (id) {
            SetupStepId.PRECISE_LOCATION -> permissionLauncher.launch(
                arrayOf(
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION,
                ),
            )
            SetupStepId.BACKGROUND_LOCATION -> backgroundLocationLauncher.launch(
                Manifest.permission.ACCESS_BACKGROUND_LOCATION,
            )
            SetupStepId.DRIVE_DETECTION -> permissionLauncher.launch(
                arrayOf(Manifest.permission.ACTIVITY_RECOGNITION),
            )
            SetupStepId.NEARBY_DEVICES -> permissionLauncher.launch(
                arrayOf(Manifest.permission.BLUETOOTH_CONNECT),
            )
            SetupStepId.NOTIFICATIONS -> permissionLauncher.launch(
                arrayOf(Manifest.permission.POST_NOTIFICATIONS),
            )
            SetupStepId.BATTERY -> runCatching {
                context.startActivity(
                    Intent(
                        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        Uri.parse("package:${context.packageName}"),
                    ),
                )
            }.onFailure { showToast(context, "No battery settings screen on this phone") }
            SetupStepId.HIBERNATION -> openAppInfo(context)
            SetupStepId.CAR -> showDevicePicker = true
            SetupStepId.SYNC_SERVER -> Unit
        }
    }

    fun saveBackend() {
        val url = backendUrl.trim()
        when {
            !url.startsWith("https://") -> showToast(context, "The address must start with https://")
            ingestToken.isBlank() -> showToast(context, "The ingest token is required")
            else -> scope.launch {
                app.tokenStore.saveBackend(url, ingestToken)
                configPresent = true
                app.diagnostics("settings", "Backend configuration saved")
                showToast(context, "Sync server saved")
            }
        }
    }

    val syncServerForm: @Composable () -> Unit = {
        SyncServerFields(
            backendUrl = backendUrl,
            onBackendUrlChange = { backendUrl = it },
            ingestToken = ingestToken,
            onIngestTokenChange = { ingestToken = it },
            configPresent = configPresent,
            onSave = { saveBackend() },
            onClear = {
                scope.launch {
                    app.tokenStore.clear()
                    backendUrl = ""
                    ingestToken = ""
                    configPresent = false
                    app.diagnostics("settings", "Backend configuration cleared")
                }
            },
        )
    }

    if (currentStep != null) {
        SetupFlowScreen(
            steps = steps,
            current = currentStep,
            onAction = { runStep(it) },
            onOpenAppSettings = { openAppInfo(context) },
            onSkip = { skippedSteps = skippedSteps + it },
            syncServerForm = syncServerForm,
        )
    } else {
        HomeScreen(
            steps = steps,
            live = live,
            pendingUploads = pendingUploads,
            vehicles = vehicles,
            events = events,
            syncServerForm = syncServerForm,
            onFinishSetup = { skippedSteps = emptySet() },
            onFixStep = { runStep(it) },
            onFinalize = {
                runCatching {
                    ContextCompat.startForegroundService(
                        context,
                        TripForegroundService.commandIntent(
                            context,
                            TripForegroundService.ACTION_FINALIZE,
                        ),
                    )
                }.onFailure { showToast(context, "Could not end the drive") }
            },
            onSync = {
                WorkScheduler.syncAll(context)
                showToast(context, "Upload queued")
            },
            onPairCar = { showDevicePicker = true },
            onRemoveCar = { vehicle ->
                scope.launch {
                    runCatching {
                        context.getSystemService(CompanionDeviceManager::class.java)
                            ?.disassociate(vehicle.macAddress)
                    }
                    app.database.pairedVehicleDao().delete(vehicle.macAddress)
                    app.diagnostics("pairing", "Removed vehicle ${vehicle.vehicleName}")
                }
            },
            onOpenPrivacyPolicy = {
                runCatching { uriHandler.openUri(PrivacyPolicy.URL) }
                    .onFailure { showToast(context, "Could not open the privacy policy") }
            },
        )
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

/** The screen once setup is finished (or the rest is skipped for now). */
@Composable
private fun HomeScreen(
    steps: List<SetupStep>,
    live: CaptureUiState,
    pendingUploads: Int,
    vehicles: List<PairedVehicleEntity>,
    events: List<DiagnosticEventEntity>,
    syncServerForm: @Composable () -> Unit,
    onFinishSetup: () -> Unit,
    onFixStep: (SetupStepId) -> Unit,
    onFinalize: () -> Unit,
    onSync: () -> Unit,
    onPairCar: () -> Unit,
    onRemoveCar: (PairedVehicleEntity) -> Unit,
    onOpenPrivacyPolicy: () -> Unit,
) {
    var showLog by remember { mutableStateOf(false) }
    val remaining = SetupPlan.remaining(steps)

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(Mt.Field)
            .windowInsetsPadding(WindowInsets.safeDrawing),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    modifier = Modifier
                        .size(36.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(Mt.Ink),
                    contentAlignment = Alignment.Center,
                ) {
                    CheckMark(color = Color.White, size = 22.dp)
                }
                Spacer(Modifier.width(10.dp))
                Text(
                    "Mileage Tracker",
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.semantics { heading() },
                )
            }
        }

        if (remaining > 0) {
            item {
                WhiteCard(radius = 20.dp, contentPadding = PaddingValues(16.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        StatusDot(ok = false, size = 28.dp)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(
                                if (remaining == 1) "1 setup step left" else "$remaining setup steps left",
                                fontSize = 15.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                            Text(
                                "Drives may not record until it's done.",
                                fontSize = 13.sp,
                                color = Mt.Muted,
                            )
                        }
                        Spacer(Modifier.width(8.dp))
                        QuietButton("Finish setup", onClick = onFinishSetup)
                    }
                }
            }
        }

        item { LiveDriveCard(live = live, onFinalize = onFinalize) }

        item {
            WhiteCard(radius = 20.dp, contentPadding = PaddingValues(16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    StatusDot(ok = pendingUploads == 0, size = 28.dp)
                    Spacer(Modifier.width(12.dp))
                    Text(
                        when (pendingUploads) {
                            0 -> "Every drive is uploaded"
                            1 -> "1 drive waiting to upload"
                            else -> "$pendingUploads drives waiting to upload"
                        },
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.weight(1f),
                    )
                    QuietButton("Sync now", onClick = onSync)
                }
            }
        }

        item { SectionLabel("Cars", Modifier.padding(top = 8.dp)) }
        item {
            WhiteCard(contentPadding = PaddingValues(16.dp)) {
                if (vehicles.isEmpty()) {
                    Text("No car paired yet.", fontSize = 15.sp, color = Mt.Muted)
                }
                vehicles.forEachIndexed { index, vehicle ->
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 52.dp),
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(vehicle.vehicleName, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                            Text(
                                "Records when its Bluetooth connects",
                                fontSize = 13.sp,
                                color = Mt.Muted,
                            )
                        }
                        GhostButton("Remove", onClick = { onRemoveCar(vehicle) }, color = Mt.Danger)
                    }
                    if (index < vehicles.lastIndex) HorizontalDivider(color = Mt.Hairline)
                }
                Spacer(Modifier.height(12.dp))
                QuietButton(
                    if (vehicles.isEmpty()) "Pair a car" else "Pair another car",
                    onClick = onPairCar,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }

        item { SectionLabel("Reminders", Modifier.padding(top = 8.dp)) }
        item { ReviewReminderCard() }

        item { SectionLabel("Sync server", Modifier.padding(top = 8.dp)) }
        item {
            WhiteCard(contentPadding = PaddingValues(16.dp)) { syncServerForm() }
        }

        item { SectionLabel("Phone settings", Modifier.padding(top = 8.dp)) }
        item {
            WhiteCard(contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp)) {
                steps.filter { it.id != SetupStepId.CAR && it.id != SetupStepId.SYNC_SERVER }
                    .forEach { step ->
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 44.dp),
                        ) {
                            StatusDot(ok = step.done)
                            Spacer(Modifier.width(12.dp))
                            Text(
                                SetupPlan.copy(step.id).label,
                                fontSize = 15.sp,
                                modifier = Modifier.weight(1f),
                            )
                            if (step.done) {
                                Text("On", fontSize = 13.sp, color = Mt.Muted)
                            } else {
                                GhostButton("Fix", onClick = { onFixStep(step.id) }, color = Mt.Accent)
                            }
                        }
                    }
            }
        }

        item { SectionLabel("Privacy", Modifier.padding(top = 8.dp)) }
        item {
            WhiteCard(contentPadding = PaddingValues(16.dp)) {
                Text(
                    PrivacyPolicy.NOTICE_AT_COLLECTION,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    color = Mt.Ink2,
                )
                GhostButton("Read the privacy policy", onClick = onOpenPrivacyPolicy, color = Mt.Accent)
            }
        }

        item {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(top = 8.dp),
            ) {
                SectionLabel(
                    "Diagnostic log (last ${DiagnosticEventEntity.MAX_ROWS})",
                    Modifier.weight(1f),
                )
                GhostButton(
                    if (showLog) "Hide" else "Show",
                    onClick = { showLog = !showLog },
                    color = Mt.Accent,
                )
            }
        }
        if (showLog) {
            if (events.isEmpty()) {
                item { Text("No events recorded yet.", fontSize = 14.sp, color = Mt.Muted) }
            } else {
                items(events, key = { it.id }) { event -> DiagnosticEventRow(event) }
            }
        }
    }
}

@Composable
private fun LiveDriveCard(live: CaptureUiState, onFinalize: () -> Unit) {
    val (label, container, content) = when (live.state) {
        TripState.RECORDING -> Triple("Recording", Mt.AccentSoft, Mt.AccentHover)
        TripState.GRACE_PAUSE -> Triple("Paused", Mt.WarningSoft, Mt.WarningInk)
        TripState.FINALIZED -> Triple("Drive saved", Mt.SuccessSoft, Mt.SuccessText)
        TripState.IDLE -> Triple("Ready", Mt.SuccessSoft, Mt.SuccessText)
    }
    WhiteCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Pill(label, container, content)
            Spacer(Modifier.width(10.dp))
            val since = live.startedAtMs?.let { " · since ${formatClock(it)}" }.orEmpty()
            live.vehicleName?.let {
                Text(
                    it + since,
                    fontSize = 14.sp,
                    color = Mt.Muted,
                    maxLines = 1,
                )
            }
        }
        if (live.state == TripState.IDLE) {
            Spacer(Modifier.height(14.dp))
            Text("Waiting for your car", fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
            Text(
                "A drive starts when a paired car's Bluetooth connects.",
                fontSize = 14.sp,
                color = Mt.Muted,
            )
        } else {
            Spacer(Modifier.height(16.dp))
            Row(verticalAlignment = Alignment.Bottom) {
                Text(String.format(Locale.US, "%.1f", live.distanceMiles), style = FigureStyle)
                Spacer(Modifier.width(6.dp))
                Text(
                    "mi",
                    fontSize = 22.sp,
                    fontWeight = FontWeight.Medium,
                    color = Mt.Muted,
                    modifier = Modifier.padding(bottom = 6.dp),
                )
            }
            Spacer(Modifier.height(8.dp))
            Text(
                if (live.state == TripState.GRACE_PAUSE) {
                    "Car disconnected. Ends in ${live.graceRemainingMs / 1000}s unless it reconnects."
                } else {
                    "${live.acceptedFixes} GPS points so far"
                },
                fontSize = 14.sp,
                color = Mt.Muted,
            )
            Spacer(Modifier.height(16.dp))
            QuietButton(
                "End this drive now",
                onClick = onFinalize,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

@Composable
private fun SyncServerFields(
    backendUrl: String,
    onBackendUrlChange: (String) -> Unit,
    ingestToken: String,
    onIngestTokenChange: (String) -> Unit,
    configPresent: Boolean,
    onSave: () -> Unit,
    onClear: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        OutlinedTextField(
            value = backendUrl,
            onValueChange = onBackendUrlChange,
            label = { Text("Worker address") },
            placeholder = { Text("https://mileage.example.workers.dev") },
            singleLine = true,
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = ingestToken,
            onValueChange = onIngestTokenChange,
            label = { Text("Ingest token") },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth(),
        )
        if (configPresent) {
            Text(
                "Saved on this phone, encrypted with an Android Keystore key.",
                fontSize = 13.sp,
                color = Mt.Muted,
            )
        }
        InkButton("Save", onClick = onSave, modifier = Modifier.fillMaxWidth())
        if (configPresent) {
            GhostButton("Clear", onClick = onClear, color = Mt.Danger, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun DiagnosticEventRow(event: DiagnosticEventEntity) {
    val color = when (event.level) {
        DiagnosticEventEntity.LEVEL_ERROR -> Mt.Danger
        DiagnosticEventEntity.LEVEL_WARN -> Mt.WarningInk
        else -> Mt.Muted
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
                color = Mt.Ink,
            )
            HorizontalDivider(modifier = Modifier.padding(top = 6.dp), color = Mt.Hairline)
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

private fun formatClock(epochMillis: Long): String = Instant.ofEpochMilli(epochMillis)
    .atZone(ZoneId.systemDefault())
    .format(DateTimeFormatter.ofPattern("h:mm a", Locale.US))
