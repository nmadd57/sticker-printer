package build.sticker.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.widget.ArrayAdapter
import java.util.UUID

private fun shortUuid(short: Int): UUID = UUID.fromString("%08x-0000-1000-8000-00805f9b34fb".format(short))

private val SERVICE = shortUuid(0xff00)
private val NOTIFY_CONFIG = shortUuid(0x2902)
private const val TIMEOUT_MS = 15_000L
private const val MTU = 247

/**
 * Bluetooth Low Energy link to a Phomemo T02. Only the printer service of a
 * device the user picked can be reached through it.
 *
 * Permissions are asked for through [withPermissions] before anything else, so
 * the missing-permission lint check does not apply.
 */
@SuppressLint("MissingPermission")
class BlePrinter(
    private val context: Context,
    private val withPermissions: (Array<String>, (Boolean) -> Unit) -> Unit,
) : PrinterLink {
    override var onNotify: (String, ByteArray) -> Unit = { _, _ -> }

    private val main = Handler(Looper.getMainLooper())
    private val adapter get() = context.getSystemService(BluetoothManager::class.java)?.adapter
    private var device: BluetoothDevice? = null
    private var gatt: BluetoothGatt? = null
    private var mtu = 23
    private var ready = false
    private var stopChoosing: (() -> Unit)? = null

    // The one operation waiting for Bluetooth to answer.
    private var waiting: ((Result<Any>) -> Unit)? = null
    private val tooSlow = Runnable { fail("The printer did not answer"); drop() }

    private fun await(done: (Result<Any>) -> Unit) {
        waiting = done
        main.postDelayed(tooSlow, TIMEOUT_MS)
    }

    private fun answer(result: Result<Any>) {
        main.removeCallbacks(tooSlow)
        val done = waiting ?: return
        waiting = null
        done(result)
    }

    private fun fail(message: String) = answer(Result.failure(IllegalStateException(message)))

    private fun <T> failure(message: String) = Result.failure<T>(IllegalStateException(message))

    private fun permissions() = if (Build.VERSION.SDK_INT >= 31) {
        arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
    } else {
        arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
    }

    private fun granted() = permissions().all { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }

    override fun choose(done: (Result<String>) -> Unit) {
        if (granted()) {
            scan(done)
            return
        }
        withPermissions(permissions()) { allowed ->
            if (allowed) scan(done) else done(failure("Bluetooth permission was not given"))
        }
    }

    private fun scan(done: (Result<String>) -> Unit) {
        val scanner = adapter?.takeIf { it.isEnabled }?.bluetoothLeScanner
        if (scanner == null) {
            done(failure("Turn Bluetooth on and try again"))
            return
        }
        stopChoosing?.invoke()
        val found = LinkedHashMap<String, BluetoothDevice>()
        val names = ArrayAdapter<String>(context, android.R.layout.simple_list_item_1)
        var finished = false
        lateinit var dialog: AlertDialog
        lateinit var callback: ScanCallback

        fun finish(result: Result<String>) {
            if (finished) return
            finished = true
            stopChoosing = null
            // Bluetooth may have been switched off while the list was open.
            runCatching { scanner.stopScan(callback) }
            dialog.dismiss()
            done(result)
        }

        callback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                val name = result.scanRecord?.deviceName ?: result.device.name
                val advertises = result.scanRecord?.serviceUuids?.contains(ParcelUuid(SERVICE)) == true
                if (!Rules.isPrinter(name, advertises) || found.containsKey(result.device.address)) return
                found[result.device.address] = result.device
                names.add("${name ?: "Printer"}  (${result.device.address})")
            }

            override fun onScanFailed(errorCode: Int) = finish(failure("Searching failed (error $errorCode)"))
        }
        dialog = AlertDialog.Builder(context)
            .setTitle(R.string.choose_printer)
            .setAdapter(names) { _, which ->
                val chosen = found.values.elementAt(which)
                drop()
                device = chosen
                finish(Result.success(names.getItem(which)!!.substringBefore("  (")))
            }
            .setNegativeButton(android.R.string.cancel) { _, _ -> finish(failure("No printer was chosen")) }
            .setOnCancelListener { finish(failure("No printer was chosen")) }
            .create()
        dialog.show()
        stopChoosing = { finish(failure("No printer was chosen")) }
        scanner.startScan(null, ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), callback)
    }

    @Suppress("UNCHECKED_CAST")
    override fun connect(done: (Result<List<Port>>) -> Unit) {
        val target = device
        if (target == null || !granted()) {
            done(failure("Choose a printer first"))
            return
        }
        if (waiting != null) {
            done(failure("The printer is busy"))
            return
        }
        drop()
        await { done(it as Result<List<Port>>) }
        gatt = target.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE)
        if (gatt == null) fail("Could not connect to the printer")
    }

    private fun characteristic(uuid: String): BluetoothGattCharacteristic? =
        gatt?.takeIf { ready }?.getService(SERVICE)?.characteristics?.firstOrNull { it.uuid.toString() == uuid }

    override fun startNotifications(uuid: String, done: (Result<Unit>) -> Unit) {
        val link = gatt
        val target = characteristic(uuid)
        if (link == null || target == null || waiting != null) {
            done(failure("The printer is not connected"))
            return
        }
        val config = target.getDescriptor(NOTIFY_CONFIG)
        if (!link.setCharacteristicNotification(target, true) || config == null) {
            done(failure("The printer refused notifications"))
            return
        }
        val value = if (target.properties and BluetoothGattCharacteristic.PROPERTY_NOTIFY != 0) {
            BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
        } else {
            BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
        }
        await { result -> done(result.map { }) }
        val started = if (Build.VERSION.SDK_INT >= 33) {
            link.writeDescriptor(config, value) == BluetoothStatusCodes.SUCCESS
        } else {
            @Suppress("DEPRECATION")
            config.setValue(value) && link.writeDescriptor(config)
        }
        if (!started) fail("The printer refused notifications")
    }

    override fun write(uuid: String, data: ByteArray, withResponse: Boolean, done: (Result<Unit>) -> Unit) {
        val pieces = Rules.pieces(data, mtu)
        fun send(index: Int) {
            val link = gatt
            val target = characteristic(uuid)
            if (link == null || target == null || waiting != null) {
                done(failure("The printer is not connected"))
                return
            }
            if (index == pieces.size) {
                done(Result.success(Unit))
                return
            }
            val type = if (withResponse) {
                BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
            } else {
                BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
            }
            await { result -> result.fold({ send(index + 1) }, { done(Result.failure(it)) }) }
            val started = if (Build.VERSION.SDK_INT >= 33) {
                link.writeCharacteristic(target, pieces[index], type) == BluetoothStatusCodes.SUCCESS
            } else {
                @Suppress("DEPRECATION")
                run {
                    target.writeType = type
                    target.setValue(pieces[index]) && link.writeCharacteristic(target)
                }
            }
            if (!started) fail("Sending to the printer failed")
        }
        send(0)
    }

    override fun disconnect() {
        fail("Disconnected")
        drop()
    }

    private fun drop() {
        ready = false
        mtu = 23
        val link = gatt ?: return
        gatt = null
        link.disconnect()
        link.close()
    }

    override fun close() {
        stopChoosing?.invoke()
        disconnect()
    }

    // Bluetooth answers on its own thread; everything is handled on the main one.
    private val callback = object : BluetoothGattCallback() {
        private fun current(link: BluetoothGatt, block: () -> Unit) {
            main.post { if (link === gatt) block() }
        }

        override fun onConnectionStateChange(link: BluetoothGatt, status: Int, newState: Int) = current(link) {
            if (status == BluetoothGatt.GATT_SUCCESS && newState == BluetoothProfile.STATE_CONNECTED) {
                // Larger packets, so a print job is not sent 20 bytes at a time.
                if (!link.requestMtu(MTU)) link.discoverServices()
            } else {
                drop()
                fail("The connection to the printer was lost (status $status)")
            }
        }

        override fun onMtuChanged(link: BluetoothGatt, size: Int, status: Int) = current(link) {
            if (status == BluetoothGatt.GATT_SUCCESS) mtu = size
            if (!ready && !link.discoverServices()) fail("Could not read the printer's services")
        }

        override fun onServicesDiscovered(link: BluetoothGatt, status: Int) = current(link) {
            val service = link.getService(SERVICE)
            if (status != BluetoothGatt.GATT_SUCCESS || service == null) {
                drop()
                fail("This device does not look like a T02 printer")
            } else {
                ready = true
                answer(Result.success(service.characteristics.map {
                    val properties = it.properties
                    Port(
                        uuid = it.uuid.toString(),
                        notify = properties and BluetoothGattCharacteristic.PROPERTY_NOTIFY != 0,
                        indicate = properties and BluetoothGattCharacteristic.PROPERTY_INDICATE != 0,
                        writeWithoutResponse =
                            properties and BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE != 0,
                    )
                }))
            }
        }

        override fun onDescriptorWrite(link: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) =
            current(link) { finishWrite(status) }

        override fun onCharacteristicWrite(link: BluetoothGatt, target: BluetoothGattCharacteristic, status: Int) =
            current(link) { finishWrite(status) }

        private fun finishWrite(status: Int) {
            if (status == BluetoothGatt.GATT_SUCCESS) answer(Result.success(Unit))
            else fail("Sending to the printer failed (status $status)")
        }

        // Android 13 and newer.
        override fun onCharacteristicChanged(link: BluetoothGatt, target: BluetoothGattCharacteristic, value: ByteArray) {
            val copy = value.copyOf()
            current(link) { onNotify(target.uuid.toString(), copy) }
        }

        // Android 12 and older.
        @Deprecated("Deprecated in Java")
        override fun onCharacteristicChanged(link: BluetoothGatt, target: BluetoothGattCharacteristic) {
            if (Build.VERSION.SDK_INT >= 33) return
            @Suppress("DEPRECATION")
            val copy = target.value?.copyOf() ?: return
            current(link) { onNotify(target.uuid.toString(), copy) }
        }
    }
}
