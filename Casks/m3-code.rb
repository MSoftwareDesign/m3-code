cask "m3-code" do
  version "0.1.48"
  sha256 "71fd8dfb91b3588be90a0d71ac987262f0c36ea534240860b28ccedcacb43a16"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
