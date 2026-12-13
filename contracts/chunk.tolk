import "@stdlib/gas-payments"

// Immutable, content-addressed chunk holder.
// c4 = [sealed:1 bit][ref: payload tree]. The address is hash(code, data with sealed=0),
// so the address is a function of the bytes it holds.
// Deploy: someone pre-funds the address, then sends ONE external message carrying the StateInit.
// That external is accepted exactly once (sealed 0 -> 1); later externals are rejected for free,
// so nobody can drain the prepaid rent. Internal messages are top-ups for storage rent.

fun onInternalMessage(in: InMessage) {
    // accept any value: it pays future storage rent
}

fun onExternalMessage(inMsg: slice) {
    var ds = contract.getData().beginParse();
    val sealed = ds.loadBool();
    assert (!sealed) throw 100;
    acceptExternalMessage();
    contract.setData(beginCell().storeBool(true).storeSlice(ds).endCell());
}
